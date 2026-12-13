const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const fs = require('fs');
const { analyzeSpokenTriage } = require('./llm/openrouter');
const { SECRET_KEY, authenticateToken, requireRole } = require('./middleware/auth');
const { sendPasswordResetOtpEmail } = require('./utils/mailer');

const User = require('./models/User');
const Patient = require('./models/Patient');
const Triage = require('./models/Triage');

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/asha_mitra';
const USERS_FILE = path.join(__dirname, 'users.json');

const BCRYPT_ROUNDS = 12;
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO7e1k1nJ5R6O7q9P6jM7J5J5J5J5J5J.';

app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

const normalizeOrigin = (origin) => (typeof origin === 'string' ? origin.trim().replace(/\/+$/, '') : '');

const envAllowedOrigins = [
  ...(process.env.ALLOWED_ORIGIN || '').split(','),
  process.env.FRONTEND_URL || '',
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  process.env.VERCEL_BRANCH_URL ? `https://${process.env.VERCEL_BRANCH_URL}` : '',
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : ''
]
  .map(normalizeOrigin)
  .filter(Boolean);

const defaultAllowedOrigins = [
  'https://asha-mitra.vercel.app',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
];

const allowedOriginSet = new Set([...defaultAllowedOrigins, ...envAllowedOrigins]);

function isOriginAllowed(origin) {
  if (!origin) return true;
  const cleanOrigin = normalizeOrigin(origin);
  if (allowedOriginSet.has(cleanOrigin)) return true;
  if (/^https:\/\/asha-mitra(?:-[a-z0-9-]+)?\.vercel\.app$/i.test(cleanOrigin)) {
    return true;
  }
  return false;
}

const corsOptions = {
  origin(origin, callback) {
    if (isOriginAllowed(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};

app.use(cors(corsOptions));

app.use('/api/speech-to-text', express.json({ limit: '15mb' }));
app.use(express.json({ limit: '2mb' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again in 15 minutes.' }
});

const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP requests. Please wait 15 minutes before trying again.' }
});

const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many OTP verification attempts. Please try again later.' }
});

const directoryLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many directory lookup requests. Please try again shortly.' }
});

let isMongoConnected = false;
let mongoConnectPromise = null;

async function connectToDatabase() {
  if (mongoose.connection.readyState === 1) {
    isMongoConnected = true;
    return true;
  }

  if (process.env.VERCEL && !process.env.MONGODB_URI) {
    isMongoConnected = false;
    return false;
  }

  if (!mongoConnectPromise) {
    mongoConnectPromise = mongoose.connect(MONGODB_URI, {
      serverSelectionTimeoutMS: 3000
    }).then(() => {
      isMongoConnected = true;
      const maskedUri = MONGODB_URI.replace(/\/\/(.*):(.*)@/, '//***:***@');
      console.log('✅ Connected to MongoDB database:', maskedUri);
      return true;
    }).catch(err => {
      isMongoConnected = false;
      mongoConnectPromise = null;
      console.warn('⚠️ MongoDB connection not active, operating with local JSON storage fallback:', err.message);
      return false;
    });
  }

  return mongoConnectPromise;
}

// Kick off initial connection on startup
connectToDatabase();

// Ensure MongoDB connection finishes on serverless cold starts before running API handlers
app.use('/api', async (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  await connectToDatabase();
  next();
});

// JSON File Fallback Helpers
function getJsonUsers() {
  try {
    if (fs.existsSync(USERS_FILE)) {
      return JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
    }
  } catch (err) {
    console.error('Error reading json users:', err);
  }
  return [];
}

function saveJsonUsers(users) {
  try {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), 'utf8');
  } catch (err) {
    console.error('Error saving json users:', err);
  }
}

// Security & User Store Helpers
function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function normalizePhone(phone) {
  return typeof phone === 'string' ? phone.trim().replace(/[\s-]/g, '') : '';
}

function validatePasswordStrength(password) {
  if (typeof password !== 'string') return 'Password is required.';
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[A-Z]/.test(password)) return 'Password must include at least one uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include at least one lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include at least one number.';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must include at least one special character.';
  return null;
}

function hashOtpOrJti(value) {
  return crypto.createHmac('sha256', SECRET_KEY).update(String(value)).digest('hex');
}

function timingSafeEqualHex(hexA, hexB) {
  if (!hexA || !hexB || typeof hexA !== 'string' || typeof hexB !== 'string') return false;
  const bufA = Buffer.from(hexA, 'hex');
  const bufB = Buffer.from(hexB, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeUser(user) {
  if (!user) return null;
  const raw = typeof user.toObject === 'function' ? user.toObject() : { ...user };
  const id = (raw._id || raw.id || '').toString();
  const assignedDoctorId = raw.assignedDoctorId ? raw.assignedDoctorId.toString() : null;
  delete raw.password;
  delete raw.resetOtpHash;
  delete raw.resetOtpExpires;
  delete raw.resetOtpAttempts;
  delete raw.resetOtpRequestedAt;
  delete raw.failedLoginAttempts;
  delete raw.lockUntil;
  return {
    ...raw,
    id,
    assignedDoctorId,
    areaCode: raw.areaCode || '',
    assignedDoctorName: raw.assignedDoctorName || '',
    assignedDoctorLocation: raw.assignedDoctorLocation || ''
  };
}

function normalizeAreaCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

function haversineKm(lat1, lon1, lat2, lon2) {
  if (
    !Number.isFinite(lat1) || !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) || !Number.isFinite(lon2)
  ) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function generateUniqueDoctorCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 15; attempt++) {
    let suffix = '';
    for (let i = 0; i < 5; i++) {
      suffix += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    const code = `DR-${suffix}`;
    if (isMongoConnected) {
      const exists = await User.exists({ areaCode: code });
      if (!exists) return code;
    } else {
      const users = getJsonUsers();
      if (!users.some(u => normalizeAreaCode(u.areaCode) === code)) return code;
    }
  }
  return `DR-${Date.now().toString(36).slice(-5).toUpperCase()}`;
}

async function ensureDoctorAreaCode(user) {
  if (!user || user.role !== 'Doctor' || normalizeAreaCode(user.areaCode)) {
    return user;
  }
  user.areaCode = await generateUniqueDoctorCode();
  await saveUserRecord(user);
  return user;
}

async function findDoctorByCodeOrId({ doctorCode, assignedDoctorId }) {
  const cleanCode = normalizeAreaCode(doctorCode);
  const cleanId = typeof assignedDoctorId === 'string' ? assignedDoctorId.trim() : '';
  if (!cleanCode && !cleanId) {
    return { doctor: null, error: null };
  }

  let doctor = null;
  if (cleanCode) {
    if (isMongoConnected) {
      doctor = await User.findOne({ role: 'Doctor', areaCode: cleanCode });
    } else {
      doctor = getJsonUsers().find(
        u => u.role === 'Doctor' && normalizeAreaCode(u.areaCode) === cleanCode
      ) || null;
    }
    if (!doctor) {
      return { doctor: null, error: `No registered Doctor found for connector code "${cleanCode}".` };
    }
    return { doctor, error: null };
  }

  if (isMongoConnected) {
    if (!mongoose.Types.ObjectId.isValid(cleanId)) {
      return { doctor: null, error: 'Selected Area Doctor ID is invalid.' };
    }
    doctor = await User.findOne({ _id: cleanId, role: 'Doctor' });
  } else {
    doctor = getJsonUsers().find(
      u => u.role === 'Doctor' && String(u.id) === String(cleanId)
    ) || null;
  }

  if (!doctor) {
    return { doctor: null, error: 'Selected Area Doctor was not found.' };
  }
  return { doctor, error: null };
}

async function getDoctorLinkedAshaIds(doctorId) {
  if (!doctorId) return [];
  if (isMongoConnected) {
    if (!mongoose.Types.ObjectId.isValid(doctorId)) return [];
    const ashas = await User.find({
      role: 'ASHA Worker',
      assignedDoctorId: doctorId
    }).select('_id');
    return ashas.map(a => a._id.toString());
  }
  return getJsonUsers()
    .filter(u => u.role !== 'Doctor' && String(u.assignedDoctorId) === String(doctorId))
    .map(u => String(u.id));
}

async function linkUnassignedAshaRecords(ashaId, doctorId, areaCode) {
  if (!ashaId || !doctorId) return;
  if (isMongoConnected) {
    if (!mongoose.Types.ObjectId.isValid(ashaId) || !mongoose.Types.ObjectId.isValid(doctorId)) return;
    await Promise.all([
      Patient.updateMany(
        { createdBy: ashaId, $or: [{ assignedDoctorId: null }, { assignedDoctorId: { $exists: false } }] },
        { $set: { assignedDoctorId: doctorId, areaCode: areaCode || '' } }
      ),
      Triage.updateMany(
        { ashaId, $or: [{ assignedDoctorId: null }, { assignedDoctorId: { $exists: false } }] },
        { $set: { assignedDoctorId: doctorId, areaCode: areaCode || '' } }
      )
    ]);
    return;
  }

  const patients = getJsonData(PATIENTS_FILE);
  let patientsChanged = false;
  const updatedPatients = patients.map(p => {
    if (String(p.createdBy) === String(ashaId) && !p.assignedDoctorId) {
      patientsChanged = true;
      return { ...p, assignedDoctorId: String(doctorId), areaCode: areaCode || '' };
    }
    return p;
  });
  if (patientsChanged) saveJsonData(PATIENTS_FILE, updatedPatients);

  const triages = getJsonData(TRIAGE_FILE);
  let triagesChanged = false;
  const updatedTriages = triages.map(t => {
    if (String(t.ashaId) === String(ashaId) && !t.assignedDoctorId) {
      triagesChanged = true;
      return { ...t, assignedDoctorId: String(doctorId), areaCode: areaCode || '' };
    }
    return t;
  });
  if (triagesChanged) saveJsonData(TRIAGE_FILE, updatedTriages);
}

function signSessionToken(user) {
  const id = (user._id || user.id).toString();
  return jwt.sign(
    { id, phone: user.phone, role: user.role, name: user.name, purpose: 'session' },
    SECRET_KEY,
    { expiresIn: '24h' }
  );
}

async function getUserAuthState(userId) {
  if (!userId) return { exists: false };
  if (isMongoConnected) {
    const user = await User.findById(userId).select('passwordChangedAt');
    return user ? { exists: true, passwordChangedAt: user.passwordChangedAt || null } : { exists: false };
  }
  const users = getJsonUsers();
  const user = users.find(u => String(u.id) === String(userId));
  return user ? { exists: true, passwordChangedAt: user.passwordChangedAt || null } : { exists: false };
}

const requireAuth = authenticateToken(getUserAuthState);

async function findUserByPhone(phone, includeSecrets = false) {
  if (isMongoConnected) {
    const q = User.findOne({ phone });
    return includeSecrets ? q.select('+password +resetOtpHash +resetOtpExpires +resetOtpAttempts +resetOtpRequestedAt') : q;
  }
  return getJsonUsers().find(u => u.phone === phone) || null;
}

async function findUserByEmail(email, includeSecrets = false) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  if (isMongoConnected) {
    const q = User.findOne({ email: cleanEmail });
    return includeSecrets ? q.select('+password +resetOtpHash +resetOtpExpires +resetOtpAttempts +resetOtpRequestedAt') : q;
  }
  return getJsonUsers().find(u => u.email && u.email.toLowerCase() === cleanEmail) || null;
}

async function findUserByGoogleOrEmail(googleId, email) {
  const cleanEmail = normalizeEmail(email);
  if (isMongoConnected) {
    return User.findOne({ $or: [{ googleId }, { email: cleanEmail }] });
  }
  return getJsonUsers().find(u => u.googleId === googleId || (u.email && u.email.toLowerCase() === cleanEmail)) || null;
}

async function findUserById(id, includeSecrets = false) {
  if (isMongoConnected) {
    const q = User.findById(id);
    return includeSecrets ? q.select('+password +resetOtpHash +resetOtpExpires +resetOtpAttempts +resetOtpRequestedAt') : q;
  }
  return getJsonUsers().find(u => String(u.id) === String(id)) || null;
}

async function saveUserRecord(user) {
  if (isMongoConnected && typeof user.save === 'function') {
    await user.save();
    return user;
  }
  const users = getJsonUsers();
  const idx = users.findIndex(u => String(u.id) === String(user.id));
  if (idx !== -1) {
    users[idx] = user;
  } else {
    users.push(user);
  }
  saveJsonUsers(users);
  return user;
}

async function createUserRecord(userData) {
  if (isMongoConnected) {
    const geoCoord = userData.coordinates
      ? [userData.coordinates.longitude || 80.3500, userData.coordinates.latitude || 23.8000]
      : [80.3500, 23.8000];
    const newUser = new User({
      ...userData,
      geoLocation: { type: 'Point', coordinates: geoCoord }
    });
    await newUser.save();
    return newUser;
  }
  const users = getJsonUsers();
  const newUser = {
    id: Date.now().toString(),
    failedLoginAttempts: 0,
    lockUntil: null,
    passwordChangedAt: null,
    ...userData
  };
  users.push(newUser);
  saveJsonUsers(users);
  return newUser;
}

function validateDoctorInvite(role, doctorInviteCode) {
  if (role === 'Doctor' && process.env.DOCTOR_INVITE_CODE) {
    if (!doctorInviteCode || doctorInviteCode !== process.env.DOCTOR_INVITE_CODE) {
      return 'Valid doctor authorization code is required to register as a Doctor.';
    }
  }
  return null;
}

// Google OAuth Token Verification Helper
async function verifyGoogleToken(idToken) {
  try {
    const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
    if (!GOOGLE_CLIENT_ID) {
      console.error('Google token verification failed: GOOGLE_CLIENT_ID is not configured.');
      return null;
    }

    const verifyUrl = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    const response = await fetch(verifyUrl);
    if (!response.ok) {
      const errText = await response.text();
      console.error('Google token verification HTTP error:', response.status, errText);
      return null;
    }

    const payload = await response.json();

    if (payload.iss !== 'accounts.google.com' && payload.iss !== 'https://accounts.google.com') {
      console.error('Google token verification failed: Invalid issuer', payload.iss);
      return null;
    }

    if (payload.aud !== GOOGLE_CLIENT_ID) {
      console.error('Google token verification failed: Audience mismatch.');
      return null;
    }

    const now = Math.floor(Date.now() / 1000);
    if (Number(payload.exp) < now) {
      console.error('Google token verification failed: Token expired.');
      return null;
    }

    if (payload.email_verified !== true && payload.email_verified !== 'true') {
      console.error('Google token verification failed: Google email is not verified.');
      return null;
    }

    return {
      googleId: payload.sub,
      email: normalizeEmail(payload.email),
      name: payload.name,
      picture: payload.picture
    };
  } catch (err) {
    console.error('Error during Google token verification:', err);
    return null;
  }
}

// POST /api/auth/google - Authenticate with Google
app.post('/api/auth/google', authLimiter, async (req, res) => {
  try {
    const { idToken } = req.body;
    if (!idToken) {
      return res.status(400).json({ error: 'Google ID token is required.' });
    }

    const googleUser = await verifyGoogleToken(idToken);
    if (!googleUser) {
      return res.status(401).json({ error: 'Invalid Google authentication.' });
    }

    const { googleId, email, name, picture } = googleUser;
    const user = await findUserByGoogleOrEmail(googleId, email);

    if (user) {
      if (!user.googleId) {
        user.googleId = googleId;
        await saveUserRecord(user);
      }
      await ensureDoctorAreaCode(user);
      const token = signSessionToken(user);
      return res.json({
        message: 'Google login successful',
        token,
        user: sanitizeUser(user)
      });
    }

    return res.json({
      isNewUser: true,
      googleData: { googleId, email, name, picture }
    });
  } catch (error) {
    console.error('Google Auth Error:', error);
    res.status(500).json({ error: 'Server Google authentication error' });
  }
});

// POST /api/auth/google/register - Complete Registration with Google Auth
app.post('/api/auth/google/register', authLimiter, async (req, res) => {
  try {
    const {
      idToken, name, phone, role, location, coordinates, doctorInviteCode,
      doctorCode, assignedDoctorId
    } = req.body;

    if (!idToken || !name || !phone || !location) {
      return res.status(400).json({ error: 'ID Token, Name, phone, and location are required.' });
    }

    const cleanPhone = normalizePhone(phone);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Please provide a valid 10-digit Indian phone number starting with 6, 7, 8, or 9.' });
    }

    const selectedRole = role === 'Doctor' ? 'Doctor' : 'ASHA Worker';
    const inviteErr = validateDoctorInvite(selectedRole, doctorInviteCode);
    if (inviteErr) {
      return res.status(403).json({ error: inviteErr });
    }

    let linkedDoctor = null;
    if (selectedRole === 'ASHA Worker' && (doctorCode || assignedDoctorId)) {
      const resolved = await findDoctorByCodeOrId({ doctorCode, assignedDoctorId });
      if (resolved.error) {
        return res.status(400).json({ error: resolved.error });
      }
      linkedDoctor = resolved.doctor;
    }

    const googleUser = await verifyGoogleToken(idToken);
    if (!googleUser) {
      return res.status(401).json({ error: 'Invalid Google authentication token.' });
    }

    const { googleId, email } = googleUser;
    const existingGoogleUser = await findUserByGoogleOrEmail(googleId, email);
    if (existingGoogleUser) {
      await ensureDoctorAreaCode(existingGoogleUser);
      const token = signSessionToken(existingGoogleUser);
      return res.status(200).json({
        message: 'Google account already registered. Logged in successfully!',
        token,
        user: sanitizeUser(existingGoogleUser)
      });
    }

    const existingPhoneUser = await findUserByPhone(cleanPhone);
    if (existingPhoneUser) {
      return res.status(409).json({ error: 'A user with this phone number is already registered.' });
    }

    const areaCode = selectedRole === 'Doctor'
      ? await generateUniqueDoctorCode()
      : (linkedDoctor ? normalizeAreaCode(linkedDoctor.areaCode) : '');

    const newUser = await createUserRecord({
      name: name.trim(),
      phone: cleanPhone,
      googleId,
      email,
      role: selectedRole,
      location: location.trim(),
      coordinates,
      areaCode,
      assignedDoctorId: linkedDoctor ? (linkedDoctor._id || linkedDoctor.id) : null,
      assignedDoctorName: linkedDoctor ? linkedDoctor.name : '',
      assignedDoctorLocation: linkedDoctor ? linkedDoctor.location : ''
    });

    const token = signSessionToken(newUser);
    return res.status(201).json({
      message: 'Google user registered successfully',
      token,
      user: sanitizeUser(newUser)
    });
  } catch (error) {
    console.error('Google Registration Error:', error);
    res.status(500).json({ error: 'Server Google registration error' });
  }
});

// POST /api/auth/register - Register User
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const {
      name, phone, email, password, role, location, coordinates, doctorInviteCode,
      doctorCode, assignedDoctorId
    } = req.body;

    if (!name || !phone || !email || !password || !location) {
      return res.status(400).json({ error: 'Name, phone, email, password, and location are required.' });
    }

    const cleanPhone = normalizePhone(phone);
    const cleanEmail = normalizeEmail(email);
    const cleanPass = typeof password === 'string' ? password.trim() : '';

    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      return res.status(400).json({ error: 'Please provide a valid 10-digit Indian phone number starting with 6, 7, 8, or 9.' });
    }

    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Please provide a valid email address for account recovery.' });
    }

    const passwordErr = validatePasswordStrength(cleanPass);
    if (passwordErr) {
      return res.status(400).json({ error: passwordErr });
    }

    const selectedRole = role === 'Doctor' ? 'Doctor' : 'ASHA Worker';
    const inviteErr = validateDoctorInvite(selectedRole, doctorInviteCode);
    if (inviteErr) {
      return res.status(403).json({ error: inviteErr });
    }

    let linkedDoctor = null;
    if (selectedRole === 'ASHA Worker' && (doctorCode || assignedDoctorId)) {
      const resolved = await findDoctorByCodeOrId({ doctorCode, assignedDoctorId });
      if (resolved.error) {
        return res.status(400).json({ error: resolved.error });
      }
      linkedDoctor = resolved.doctor;
    }

    if (await findUserByPhone(cleanPhone)) {
      return res.status(409).json({ error: 'An account with this phone number is already registered. Please sign in.' });
    }

    if (await findUserByEmail(cleanEmail)) {
      return res.status(409).json({ error: 'An account with this email address is already registered. Please sign in.' });
    }

    const areaCode = selectedRole === 'Doctor'
      ? await generateUniqueDoctorCode()
      : (linkedDoctor ? normalizeAreaCode(linkedDoctor.areaCode) : '');

    const passwordHash = await bcrypt.hash(cleanPass, BCRYPT_ROUNDS);
    const newUser = await createUserRecord({
      name: name.trim(),
      phone: cleanPhone,
      email: cleanEmail,
      password: passwordHash,
      role: selectedRole,
      location: location.trim(),
      coordinates,
      areaCode,
      assignedDoctorId: linkedDoctor ? (linkedDoctor._id || linkedDoctor.id) : null,
      assignedDoctorName: linkedDoctor ? linkedDoctor.name : '',
      assignedDoctorLocation: linkedDoctor ? linkedDoctor.location : ''
    });

    const token = signSessionToken(newUser);
    return res.status(201).json({
      message: 'Account registered successfully!',
      token,
      user: sanitizeUser(newUser)
    });
  } catch (error) {
    console.error('Registration Error:', error);
    res.status(500).json({ error: 'Server registration error' });
  }
});

// POST /api/auth/login - Login User
app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({ error: 'Phone number and password are required.' });
    }

    const cleanPhone = normalizePhone(phone);
    const cleanPass = typeof password === 'string' ? password.trim() : '';

    const userByPhone = await findUserByPhone(cleanPhone, true);
    if (!userByPhone) {
      await bcrypt.compare(cleanPass, DUMMY_BCRYPT_HASH);
      return res.status(401).json({ error: 'Invalid phone number or password.' });
    }

    if (userByPhone.lockUntil && new Date(userByPhone.lockUntil).getTime() > Date.now()) {
      const minutesLeft = Math.ceil((new Date(userByPhone.lockUntil).getTime() - Date.now()) / 60000);
      return res.status(429).json({
        error: `Account temporarily locked due to multiple failed attempts. Try again in ${minutesLeft} minute(s) or reset your password.`
      });
    }

    const storedHash = typeof userByPhone.password === 'string' ? userByPhone.password : '';
    const isPasswordValid = storedHash.startsWith('$2')
      ? await bcrypt.compare(cleanPass, storedHash)
      : false;

    if (!isPasswordValid) {
      const nextAttempts = (userByPhone.failedLoginAttempts || 0) + 1;
      userByPhone.failedLoginAttempts = nextAttempts;
      if (nextAttempts >= MAX_FAILED_LOGINS) {
        userByPhone.lockUntil = new Date(Date.now() + LOCKOUT_MS);
      }
      await saveUserRecord(userByPhone);
      return res.status(401).json({ error: 'Invalid phone number or password.' });
    }

    if (userByPhone.failedLoginAttempts || userByPhone.lockUntil) {
      userByPhone.failedLoginAttempts = 0;
      userByPhone.lockUntil = null;
      await saveUserRecord(userByPhone);
    }

    await ensureDoctorAreaCode(userByPhone);

    const token = signSessionToken(userByPhone);
    return res.json({
      message: 'Login successful',
      token,
      user: sanitizeUser(userByPhone)
    });
  } catch (error) {
    console.error('Login Error:', error);
    res.status(500).json({ error: 'Server login error' });
  }
});

// GET /api/auth/me - Refresh authenticated user profile (ensures Doctor areaCode exists)
app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const user = await findUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }
    await ensureDoctorAreaCode(user);
    return res.json({ user: sanitizeUser(user) });
  } catch (error) {
    console.error('Fetch Current User Error:', error);
    return res.status(500).json({ error: 'Failed to load user profile.' });
  }
});

// GET /api/doctors/nearby - Public Area Doctor Directory (no PII exposed)
app.get('/api/doctors/nearby', directoryLimiter, async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const code = normalizeAreaCode(req.query.code);
    const lat = req.query.lat !== undefined && req.query.lat !== '' ? Number(req.query.lat) : null;
    const lng = req.query.lng !== undefined && req.query.lng !== '' ? Number(req.query.lng) : null;

    let doctors = [];
    if (isMongoConnected) {
      const mongoQuery = { role: 'Doctor' };
      if (code) {
        mongoQuery.areaCode = code;
      }
      doctors = await User.find(mongoQuery)
        .select('name location areaCode coordinates geoLocation')
        .limit(100);
    } else {
      doctors = getJsonUsers().filter(u => {
        if (u.role !== 'Doctor') return false;
        if (code && normalizeAreaCode(u.areaCode) !== code) return false;
        return true;
      });
    }

    const formatted = [];
    for (const doc of doctors) {
      await ensureDoctorAreaCode(doc);
      const raw = typeof doc.toObject === 'function' ? doc.toObject() : doc;
      const docLat = raw.coordinates?.latitude ?? raw.geoLocation?.coordinates?.[1] ?? null;
      const docLng = raw.coordinates?.longitude ?? raw.geoLocation?.coordinates?.[0] ?? null;
      const distanceKm = (lat !== null && lng !== null && docLat !== null && docLng !== null)
        ? Number(haversineKm(lat, lng, Number(docLat), Number(docLng)).toFixed(1))
        : null;

      const nameStr = (raw.name || '').toLowerCase();
      const locStr = (raw.location || '').toLowerCase();
      const codeStr = (raw.areaCode || '').toLowerCase();

      if (q && !code) {
        const terms = q.split(/[\s,()]+/).filter(t => t.length >= 2);
        const textMatch = nameStr.includes(q) || locStr.includes(q) || codeStr.includes(q) ||
          terms.some(term => locStr.includes(term) || nameStr.includes(term));
        // If user also supplied GPS coordinates, keep nearby doctors even if location phrasing differs
        if (!textMatch && (distanceKm === null || distanceKm > 75)) {
          continue;
        }
      }

      formatted.push({
        id: (raw._id || raw.id).toString(),
        name: raw.name,
        location: raw.location,
        areaCode: raw.areaCode || '',
        distanceKm
      });
    }

    formatted.sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      if (a.distanceKm !== null) return -1;
      if (b.distanceKm !== null) return 1;
      return a.name.localeCompare(b.name);
    });

    return res.json({ doctors: formatted.slice(0, 20) });
  } catch (error) {
    console.error('Nearby Doctors Directory Error:', error);
    return res.status(500).json({ error: 'Failed to load area doctors.' });
  }
});

// PUT /api/asha/link-doctor - Link or Update Assigned Area Doctor for an ASHA Worker
app.put('/api/asha/link-doctor', requireAuth, requireRole('ASHA Worker'), async (req, res) => {
  try {
    const { doctorCode, assignedDoctorId } = req.body || {};
    if (!doctorCode && !assignedDoctorId) {
      return res.status(400).json({ error: 'Please provide a Doctor Connector Code or select an Area Doctor.' });
    }

    const resolved = await findDoctorByCodeOrId({ doctorCode, assignedDoctorId });
    if (resolved.error || !resolved.doctor) {
      return res.status(400).json({ error: resolved.error || 'Area Doctor not found.' });
    }

    const doctor = resolved.doctor;
    await ensureDoctorAreaCode(doctor);
    const doctorId = (doctor._id || doctor.id).toString();
    const doctorAreaCode = normalizeAreaCode(doctor.areaCode);

    const ashaUser = await findUserById(req.user.id);
    if (!ashaUser) {
      return res.status(404).json({ error: 'ASHA account not found.' });
    }

    ashaUser.assignedDoctorId = doctor._id || doctor.id;
    ashaUser.assignedDoctorName = doctor.name;
    ashaUser.assignedDoctorLocation = doctor.location;
    ashaUser.areaCode = doctorAreaCode;
    await saveUserRecord(ashaUser);

    await linkUnassignedAshaRecords(ashaUser._id || ashaUser.id, doctor._id || doctor.id, doctorAreaCode);

    return res.json({
      message: `Connected to ${doctor.name} (${doctor.location})`,
      user: sanitizeUser(ashaUser)
    });
  } catch (error) {
    console.error('Link Doctor Error:', error);
    return res.status(500).json({ error: 'Failed to connect ASHA worker to Area Doctor.' });
  }
});

// GET /api/doctor/connected-ashas - List ASHA Workers connected to this Doctor
app.get('/api/doctor/connected-ashas', requireAuth, requireRole('Doctor', 'ANM Supervisor'), async (req, res) => {
  try {
    let ashas = [];
    if (isMongoConnected) {
      if (!mongoose.Types.ObjectId.isValid(req.user.id)) {
        return res.json({ ashas: [] });
      }
      ashas = await User.find({
        role: 'ASHA Worker',
        assignedDoctorId: req.user.id
      }).select('name phone location createdAt').sort({ createdAt: -1 });
    } else {
      ashas = getJsonUsers().filter(
        u => u.role !== 'Doctor' && String(u.assignedDoctorId) === String(req.user.id)
      );
    }

    const formatted = ashas.map(a => {
      const raw = typeof a.toObject === 'function' ? a.toObject() : a;
      return {
        id: (raw._id || raw.id).toString(),
        name: raw.name,
        phone: raw.phone,
        location: raw.location,
        createdAt: raw.createdAt || null
      };
    });

    return res.json({ ashas: formatted });
  } catch (error) {
    console.error('Connected ASHAs Error:', error);
    return res.status(500).json({ error: 'Failed to load connected ASHA workers.' });
  }
});

// POST /api/auth/forgot-password - Request Email OTP for Password Reset
app.post('/api/auth/forgot-password', otpRequestLimiter, async (req, res) => {
  const genericResponse = {
    message: 'If an account with that email exists, a 6-digit verification OTP has been sent.'
  };

  try {
    const cleanEmail = normalizeEmail(req.body?.email);
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }

    const user = await findUserByEmail(cleanEmail, true);
    if (!user) {
      return res.status(200).json(genericResponse);
    }

    if (user.resetOtpRequestedAt) {
      const elapsed = Date.now() - new Date(user.resetOtpRequestedAt).getTime();
      if (elapsed < OTP_COOLDOWN_MS) {
        const waitSeconds = Math.ceil((OTP_COOLDOWN_MS - elapsed) / 1000);
        return res.status(429).json({
          error: `Please wait ${waitSeconds} second(s) before requesting another OTP.`
        });
      }
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    user.resetOtpHash = hashOtpOrJti(otp);
    user.resetOtpExpires = new Date(Date.now() + OTP_EXPIRY_MS);
    user.resetOtpAttempts = 0;
    user.resetOtpRequestedAt = new Date();
    await saveUserRecord(user);

    await sendPasswordResetOtpEmail({
      to: user.email,
      name: user.name,
      otp,
      expiresMinutes: 10
    });

    return res.status(200).json(genericResponse);
  } catch (error) {
    console.error('Forgot Password Error:', error);
    return res.status(500).json({ error: 'Unable to send verification email right now. Please try again later.' });
  }
});

// POST /api/auth/verify-reset-otp - Verify Email OTP & Issue Single-Use Reset Token
app.post('/api/auth/verify-reset-otp', otpVerifyLimiter, async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body?.email);
    const cleanOtp = typeof req.body?.otp === 'string' ? req.body.otp.trim() : '';

    if (!isValidEmail(cleanEmail) || !/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ error: 'Please provide a valid email and 6-digit OTP.' });
    }

    const user = await findUserByEmail(cleanEmail, true);
    if (!user || !user.resetOtpHash || !user.resetOtpExpires) {
      return res.status(400).json({ error: 'Invalid or expired OTP.' });
    }

    if (new Date(user.resetOtpExpires).getTime() < Date.now()) {
      user.resetOtpHash = null;
      user.resetOtpExpires = null;
      user.resetOtpAttempts = 0;
      await saveUserRecord(user);
      return res.status(400).json({ error: 'OTP has expired. Please request a new one.' });
    }

    if ((user.resetOtpAttempts || 0) >= MAX_OTP_ATTEMPTS) {
      user.resetOtpHash = null;
      user.resetOtpExpires = null;
      await saveUserRecord(user);
      return res.status(429).json({ error: 'Too many invalid OTP attempts. Please request a new OTP.' });
    }

    const candidateHash = hashOtpOrJti(cleanOtp);
    if (!timingSafeEqualHex(candidateHash, user.resetOtpHash)) {
      user.resetOtpAttempts = (user.resetOtpAttempts || 0) + 1;
      if (user.resetOtpAttempts >= MAX_OTP_ATTEMPTS) {
        user.resetOtpHash = null;
        user.resetOtpExpires = null;
      }
      await saveUserRecord(user);
      return res.status(400).json({ error: 'Invalid or expired OTP.' });
    }

    const jti = crypto.randomBytes(24).toString('hex');
    user.resetOtpHash = hashOtpOrJti(jti);
    user.resetOtpExpires = new Date(Date.now() + OTP_EXPIRY_MS);
    user.resetOtpAttempts = 0;
    await saveUserRecord(user);

    const userId = (user._id || user.id).toString();
    const resetToken = jwt.sign(
      { id: userId, email: user.email, jti, purpose: 'password_reset' },
      SECRET_KEY,
      { expiresIn: '10m' }
    );

    return res.json({
      message: 'OTP verified successfully. You may now set a new password.',
      resetToken
    });
  } catch (error) {
    console.error('Verify OTP Error:', error);
    return res.status(500).json({ error: 'Failed to verify OTP.' });
  }
});

// POST /api/auth/reset-password - Set New Password Using Verified Reset Token
app.post('/api/auth/reset-password', otpVerifyLimiter, async (req, res) => {
  try {
    const { resetToken, newPassword } = req.body;
    const cleanPass = typeof newPassword === 'string' ? newPassword.trim() : '';

    if (!resetToken) {
      return res.status(400).json({ error: 'Reset verification token is required.' });
    }

    const passwordErr = validatePasswordStrength(cleanPass);
    if (passwordErr) {
      return res.status(400).json({ error: passwordErr });
    }

    let payload;
    try {
      payload = jwt.verify(resetToken, SECRET_KEY);
    } catch (err) {
      return res.status(401).json({ error: 'Reset session expired or invalid. Please request a new OTP.' });
    }

    if (payload.purpose !== 'password_reset' || !payload.id || !payload.jti) {
      return res.status(401).json({ error: 'Invalid password reset token.' });
    }

    const user = await findUserById(payload.id, true);
    if (!user || !user.resetOtpHash || !user.resetOtpExpires || new Date(user.resetOtpExpires).getTime() < Date.now()) {
      return res.status(401).json({ error: 'Reset session expired or already used. Please request a new OTP.' });
    }

    const expectedJtiHash = hashOtpOrJti(payload.jti);
    if (!timingSafeEqualHex(expectedJtiHash, user.resetOtpHash)) {
      return res.status(401).json({ error: 'Reset token has already been used or is invalid.' });
    }

    if (typeof user.password === 'string' && user.password.startsWith('$2')) {
      const isSamePassword = await bcrypt.compare(cleanPass, user.password);
      if (isSamePassword) {
        return res.status(400).json({ error: 'New password must be different from your current password.' });
      }
    }

    user.password = await bcrypt.hash(cleanPass, BCRYPT_ROUNDS);
    user.passwordChangedAt = new Date();
    user.resetOtpHash = null;
    user.resetOtpExpires = null;
    user.resetOtpAttempts = 0;
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    await saveUserRecord(user);

    return res.json({
      message: 'Password has been reset successfully. You can now sign in with your new password.'
    });
  } catch (error) {
    console.error('Reset Password Error:', error);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// JSON File Fallback Helpers for Patients & Triage
const PATIENTS_FILE = path.join(__dirname, 'patients.json');
const TRIAGE_FILE = path.join(__dirname, 'triage.json');

function getJsonData(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (err) {
    console.error(`Error reading ${filePath}:`, err);
  }
  return [];
}

function saveJsonData(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error(`Error saving ${filePath}:`, err);
  }
}

function isSupervisorOrDoctor(role) {
  return role === 'Doctor' || role === 'ANM Supervisor';
}

function formatTriageDate(dateVal) {
  return new Date(dateVal || Date.now()).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
    timeZone: 'Asia/Kolkata'
  });
}

// GET /api/patients - Fetch Patients (Doctor sees only patients assigned to them / their connected ASHAs; ASHA sees own)
app.get('/api/patients', requireAuth, async (req, res) => {
  try {
    const canViewAll = isSupervisorOrDoctor(req.user.role);
    if (isMongoConnected) {
      let query = {};
      if (!canViewAll) {
        if (!mongoose.Types.ObjectId.isValid(req.user.id)) {
          return res.json([]);
        }
        query = { createdBy: req.user.id };
      } else {
        const linkedAshaIds = await getDoctorLinkedAshaIds(req.user.id);
        const orClauses = [];
        if (mongoose.Types.ObjectId.isValid(req.user.id)) {
          orClauses.push({ assignedDoctorId: req.user.id });
          orClauses.push({ createdBy: req.user.id });
        }
        if (linkedAshaIds.length > 0) {
          orClauses.push({
            createdBy: { $in: linkedAshaIds },
            $or: [{ assignedDoctorId: null }, { assignedDoctorId: { $exists: false } }]
          });
        }
        query = orClauses.length > 0 ? { $or: orClauses } : { _id: null };
      }
      const patients = await Patient.find(query).sort({ createdAt: -1 });
      const formatted = patients.map(p => {
        const obj = p.toObject();
        return { ...obj, id: obj._id.toString() };
      });
      return res.json(formatted);
    }
    const patients = getJsonData(PATIENTS_FILE);
    if (!canViewAll) {
      return res.json(patients.filter(p => String(p.createdBy) === String(req.user.id)));
    }
    const linkedAshaIds = await getDoctorLinkedAshaIds(req.user.id);
    const filtered = patients.filter(p =>
      String(p.assignedDoctorId) === String(req.user.id) ||
      String(p.createdBy) === String(req.user.id) ||
      (!p.assignedDoctorId && p.createdBy && linkedAshaIds.includes(String(p.createdBy)))
    );
    return res.json(filtered);
  } catch (error) {
    console.error('Fetch Patients Error:', error);
    res.status(500).json({ error: 'Failed to fetch patients' });
  }
});

// POST /api/patients - Create Patient
app.post('/api/patients', requireAuth, async (req, res) => {
  try {
    const { name, age, gender, village, phone, notes } = req.body;
    const createdBy = req.user.id;
    if (!name || !age || !gender || !village) {
      return res.status(400).json({ error: 'Name, age, gender, and village are required.' });
    }

    const currentUser = await findUserById(req.user.id);
    const isDoctorUser = isSupervisorOrDoctor(req.user.role);
    const resolvedDoctorId = isDoctorUser
      ? req.user.id
      : (currentUser?.assignedDoctorId ? currentUser.assignedDoctorId.toString() : null);
    const resolvedAreaCode = normalizeAreaCode(currentUser?.areaCode);

    if (isMongoConnected) {
      const newPatient = new Patient({
        name: String(name).trim(),
        age: Number(age),
        gender,
        village: String(village).trim(),
        phone: phone || '',
        notes: notes || '',
        createdBy: mongoose.Types.ObjectId.isValid(createdBy) ? createdBy : null,
        assignedDoctorId: resolvedDoctorId && mongoose.Types.ObjectId.isValid(resolvedDoctorId) ? resolvedDoctorId : null,
        areaCode: resolvedAreaCode
      });
      await newPatient.save();
      const obj = newPatient.toObject();
      return res.status(201).json({ ...obj, id: obj._id.toString() });
    }

    const patients = getJsonData(PATIENTS_FILE);
    const newPatient = {
      id: Date.now().toString(),
      name: String(name).trim(),
      age: Number(age),
      gender,
      village: String(village).trim(),
      phone: phone || '',
      notes: notes || '',
      createdBy: createdBy || null,
      assignedDoctorId: resolvedDoctorId || null,
      areaCode: resolvedAreaCode,
      createdAt: new Date().toISOString()
    };
    patients.unshift(newPatient);
    saveJsonData(PATIENTS_FILE, patients);
    return res.status(201).json(newPatient);
  } catch (error) {
    console.error('Create Patient Error:', error);
    res.status(500).json({ error: 'Failed to create patient' });
  }
});

// GET /api/triage - Fetch Triage History (Doctor sees only triages from their assigned/connected ASHAs; ASHA sees own)
app.get('/api/triage', requireAuth, async (req, res) => {
  try {
    const canViewAll = isSupervisorOrDoctor(req.user.role);
    if (isMongoConnected) {
      let query = {};
      if (!canViewAll) {
        const orClauses = [];
        if (mongoose.Types.ObjectId.isValid(req.user.id)) {
          orClauses.push({ ashaId: req.user.id });
        }
        if (req.user.name) {
          orClauses.push({ ashaName: req.user.name });
        }
        query = orClauses.length > 0 ? { $or: orClauses } : { _id: null };
      } else {
        const linkedAshaIds = await getDoctorLinkedAshaIds(req.user.id);
        const orClauses = [];
        if (mongoose.Types.ObjectId.isValid(req.user.id)) {
          orClauses.push({ assignedDoctorId: req.user.id });
          orClauses.push({ verifiedById: req.user.id });
        }
        if (linkedAshaIds.length > 0) {
          orClauses.push({
            ashaId: { $in: linkedAshaIds },
            $or: [{ assignedDoctorId: null }, { assignedDoctorId: { $exists: false } }]
          });
        }
        query = orClauses.length > 0 ? { $or: orClauses } : { _id: null };
      }
      const records = await Triage.find(query).sort({ createdAt: -1 });
      const formatted = records.map(r => {
        const obj = r.toObject();
        return {
          ...obj,
          id: obj._id.toString(),
          date: obj.createdAt ? formatTriageDate(obj.createdAt) : (obj.date || formatTriageDate())
        };
      });
      return res.json(formatted);
    }
    const records = getJsonData(TRIAGE_FILE);
    if (!canViewAll) {
      const filtered = records.filter(r =>
        (r.ashaId && String(r.ashaId) === String(req.user.id)) ||
        (r.ashaName && r.ashaName === req.user.name)
      );
      return res.json(filtered);
    }
    const linkedAshaIds = await getDoctorLinkedAshaIds(req.user.id);
    const filtered = records.filter(r =>
      String(r.assignedDoctorId) === String(req.user.id) ||
      String(r.verifiedById) === String(req.user.id) ||
      (!r.assignedDoctorId && r.ashaId && linkedAshaIds.includes(String(r.ashaId)))
    );
    return res.json(filtered);
  } catch (error) {
    console.error('Fetch Triage Error:', error);
    res.status(500).json({ error: 'Failed to fetch triage records' });
  }
});

// POST /api/triage - Create Triage Record
app.post('/api/triage', requireAuth, async (req, res) => {
  try {
    const {
      patientId, patientName, patientAge, patientGender, patientDetails, village, urgency,
      language, symptoms, vitals, advice, transcript, translation, audioUrl,
      txHash, blockNumber, dataHash, anchoredAt, coordinates,
      doctorUrgency, doctorSymptoms, doctorMessage,
      date
    } = req.body;
    const ashaName = req.user.name || req.body.ashaName;
    const isDoctorUser = isSupervisorOrDoctor(req.user.role);
    const safeVerificationStatus = isDoctorUser && req.body.doctorVerificationStatus ? req.body.doctorVerificationStatus : 'pending';
    const safeVerifiedBy = isDoctorUser && req.body.verifiedBy ? req.user.name : null;

    if (!patientName || !ashaName || !urgency) {
      return res.status(400).json({ error: 'Patient name, ASHA name, and urgency are required.' });
    }

    const currentUser = await findUserById(req.user.id);
    const resolvedDoctorId = isDoctorUser
      ? req.user.id
      : (currentUser?.assignedDoctorId ? currentUser.assignedDoctorId.toString() : null);
    const resolvedAreaCode = normalizeAreaCode(currentUser?.areaCode);

    const currentFormattedDate = date || formatTriageDate();
    const resolvedDetails = patientDetails || (patientAge && patientGender ? `${patientAge} years · ${patientGender}` : '');

    if (isMongoConnected) {
      const newTriage = new Triage({
        patientId: patientId || '',
        patientName,
        patientAge: patientAge !== undefined && patientAge !== '' ? Number(patientAge) : undefined,
        patientGender: patientGender || undefined,
        patientDetails: resolvedDetails,
        village,
        ashaId: mongoose.Types.ObjectId.isValid(req.user.id) ? req.user.id : undefined,
        ashaName,
        assignedDoctorId: resolvedDoctorId && mongoose.Types.ObjectId.isValid(resolvedDoctorId) ? resolvedDoctorId : null,
        areaCode: resolvedAreaCode,
        language: language || '',
        urgency,
        symptoms: symptoms || [],
        vitals: vitals || {},
        advice: advice || '',
        transcript: transcript || '',
        translation: translation || '',
        audioUrl: audioUrl || '',
        txHash: txHash || '',
        blockNumber: blockNumber || null,
        dataHash: dataHash || '',
        anchoredAt: anchoredAt ? new Date(anchoredAt) : new Date(),
        coordinates: coordinates || null,
        doctorVerificationStatus: safeVerificationStatus,
        verifiedById: safeVerifiedBy && mongoose.Types.ObjectId.isValid(req.user.id) ? req.user.id : undefined,
        verifiedBy: safeVerifiedBy,
        verifiedAt: safeVerifiedBy ? new Date() : null,
        doctorUrgency: doctorUrgency || urgency,
        doctorSymptoms: doctorSymptoms || symptoms || [],
        doctorMessage: isDoctorUser ? (doctorMessage || '') : ''
      });
      await newTriage.save();
      const obj = newTriage.toObject();
      return res.status(201).json({
        ...obj,
        id: obj._id.toString(),
        date: currentFormattedDate
      });
    }

    const records = getJsonData(TRIAGE_FILE);
    const newRecord = {
      id: 'triage-' + Date.now(),
      patientId: patientId || '',
      patientName,
      patientAge,
      patientGender,
      patientDetails: resolvedDetails,
      village,
      ashaId: req.user.id,
      ashaName,
      assignedDoctorId: resolvedDoctorId || null,
      areaCode: resolvedAreaCode,
      language: language || '',
      urgency,
      symptoms: symptoms || [], vitals: vitals || {}, advice: advice || '',
      transcript: transcript || '', translation: translation || '',
      audioUrl: audioUrl || '', txHash: txHash || '', blockNumber: blockNumber || null,
      dataHash: dataHash || '',
      anchoredAt: anchoredAt || new Date().toISOString(),
      coordinates: coordinates || null,
      doctorVerificationStatus: safeVerificationStatus,
      verifiedById: safeVerifiedBy ? req.user.id : null,
      verifiedBy: safeVerifiedBy,
      verifiedAt: safeVerifiedBy ? new Date().toISOString() : null,
      doctorUrgency: doctorUrgency || urgency,
      doctorSymptoms: doctorSymptoms || symptoms || [],
      doctorMessage: isDoctorUser ? (doctorMessage || '') : '',
      date: currentFormattedDate
    };
    records.unshift(newRecord);
    saveJsonData(TRIAGE_FILE, records);
    return res.status(201).json(newRecord);

  } catch (error) {
    console.error('Create Triage Error:', error);
    res.status(500).json({ error: 'Failed to create triage record' });
  }
});

// PUT /api/triage/:id/verify - Doctor Triage Verification & Message Route
app.put('/api/triage/:id/verify', requireAuth, requireRole('Doctor', 'ANM Supervisor'), async (req, res) => {
  try {
    const { id } = req.params;
    const { doctorUrgency, doctorSymptoms, doctorMessage } = req.body;
    const verifiedBy = req.user.name || req.body.verifiedBy;

    if (!verifiedBy) {
      return res.status(400).json({ error: 'Doctor name (verifiedBy) is required.' });
    }

    const linkedAshaIds = await getDoctorLinkedAshaIds(req.user.id);
    const canVerifyRecord = (record) => {
      if (record.assignedDoctorId && String(record.assignedDoctorId) === String(req.user.id)) return true;
      if (record.verifiedById && String(record.verifiedById) === String(req.user.id)) return true;
      if (!record.assignedDoctorId && record.ashaId && linkedAshaIds.includes(String(record.ashaId))) return true;
      return false;
    };

    if (isMongoConnected) {
      if (!mongoose.Types.ObjectId.isValid(id)) {
        return res.status(404).json({ error: 'Triage record not found' });
      }
      const triage = await Triage.findById(id);
      if (!triage) {
        return res.status(404).json({ error: 'Triage record not found' });
      }
      if (!canVerifyRecord(triage)) {
        return res.status(403).json({ error: 'Access denied: this triage record belongs to another area doctor.' });
      }

      if (!triage.assignedDoctorId && mongoose.Types.ObjectId.isValid(req.user.id)) {
        triage.assignedDoctorId = req.user.id;
      }
      triage.doctorVerificationStatus = 'verified';
      triage.verifiedById = mongoose.Types.ObjectId.isValid(req.user.id) ? req.user.id : undefined;
      triage.verifiedBy = verifiedBy;
      triage.verifiedAt = new Date();
      if (doctorUrgency) triage.doctorUrgency = doctorUrgency;
      if (doctorSymptoms) triage.doctorSymptoms = doctorSymptoms;
      if (doctorMessage !== undefined) triage.doctorMessage = doctorMessage;

      await triage.save();
      const obj = triage.toObject();
      return res.json({
        ...obj,
        id: obj._id.toString(),
        date: obj.createdAt ? formatTriageDate(obj.createdAt) : formatTriageDate()
      });
    }

    // JSON Fallback
    const records = getJsonData(TRIAGE_FILE);
    const index = records.findIndex(r => r.id === id || r._id === id);
    if (index === -1) {
      return res.status(404).json({ error: 'Triage record not found' });
    }
    if (!canVerifyRecord(records[index])) {
      return res.status(403).json({ error: 'Access denied: this triage record belongs to another area doctor.' });
    }

    records[index] = {
      ...records[index],
      assignedDoctorId: records[index].assignedDoctorId || req.user.id,
      doctorVerificationStatus: 'verified',
      verifiedById: req.user.id,
      verifiedBy,
      verifiedAt: new Date().toISOString(),
      doctorUrgency: doctorUrgency || records[index].doctorUrgency || records[index].urgency,
      doctorSymptoms: doctorSymptoms || records[index].doctorSymptoms || records[index].symptoms,
      doctorMessage: doctorMessage !== undefined ? doctorMessage : (records[index].doctorMessage || '')
    };

    saveJsonData(TRIAGE_FILE, records);
    return res.json(records[index]);
  } catch (error) {
    console.error('Verify Triage Error:', error);
    res.status(500).json({ error: 'Failed to verify triage record' });
  }
});

// POST /api/speech-to-text - Sarvam AI Speech-to-Text Proxy
app.post('/api/speech-to-text', requireAuth, async (req, res) => {
  try {
    const { audio, languageCode } = req.body;
    const apiKey = process.env.SARVAM_API_KEY;

    if (!audio) {
      return res.status(400).json({ error: 'Audio payload is required.' });
    }

    if (!apiKey) {
      console.warn('⚠️ Sarvam API key missing in environment. Set SARVAM_API_KEY in backend/.env');
      return res.status(400).json({
        error: 'Sarvam API key is not configured.',
        fallback: true
      });
    }

    // Convert base64 data to Blob Buffer safely
    let base64Data = audio;
    let mimeType = 'audio/webm';
    let filename = 'audio.webm';

    if (typeof audio === 'string' && audio.includes(',')) {
      const parts = audio.split(',');
      base64Data = parts[1];
      const mimeMatch = parts[0].match(/data:([^;]+);/);
      if (mimeMatch) {
        mimeType = mimeMatch[1].split(';')[0]; // Extract base mimeType without codecs parameter
        if (mimeType.includes('mp4') || mimeType.includes('m4a')) filename = 'audio.mp4';
        else if (mimeType.includes('wav')) filename = 'audio.wav';
        else if (mimeType.includes('ogg')) filename = 'audio.ogg';
        else if (mimeType.includes('mp3')) filename = 'audio.mp3';
      }
    } else if (typeof audio === 'string') {
      base64Data = audio.replace(/^data:[^;]+;base64,/, '');
    }

    const buffer = Buffer.from(base64Data, 'base64');
    const audioBlob = new Blob([buffer], { type: mimeType });

    // Build multipart/form-data for Sarvam STT API
    const formData = new FormData();
    formData.append('file', audioBlob, filename);
    formData.append('model', 'saaras:v3');

    // Language code mapping (hi-IN, en-IN, mr-IN)
    let lang = 'hi-IN';
    if (languageCode === 'en' || languageCode === 'en-IN') lang = 'en-IN';
    else if (languageCode === 'mr' || languageCode === 'mr-IN') lang = 'mr-IN';
    else if (languageCode === 'hi' || languageCode === 'hi-IN') lang = 'hi-IN';
    else lang = 'unknown';

    formData.append('language_code', lang);

    const sarvamRes = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey
      },
      body: formData
    });

    const data = await sarvamRes.json();

    if (!sarvamRes.ok) {
      console.error('Sarvam STT API Error:', data);
      return res.status(sarvamRes.status).json({
        error: data.message || 'Sarvam AI speech recognition failed.',
        fallback: true
      });
    }

    return res.json({
      transcript: data.transcript || '',
      language_code: data.language_code || lang
    });
  } catch (error) {
    console.error('Speech-to-Text Error:', error);
    res.status(500).json({ error: 'Internal speech-to-text error', fallback: true });
  }
});

// POST /api/translate - Sarvam AI Translation Proxy (Hindi/Marathi -> English)
app.post('/api/translate', requireAuth, async (req, res) => {
  try {
    const { text, sourceLanguageCode } = req.body;
    const apiKey = process.env.SARVAM_API_KEY;

    if (!text) {
      return res.status(400).json({ error: 'Text payload is required.' });
    }

    if (!apiKey) {
      return res.status(400).json({ error: 'Sarvam API key is not configured.', fallback: true });
    }

    let srcLang = sourceLanguageCode || 'hi-IN';
    if (!srcLang.includes('-')) {
      srcLang = `${srcLang}-IN`;
    }
    if (srcLang === 'en-IN') {
      return res.json({ translatedText: text }); // Already English
    }

    const sarvamRes = await fetch('https://api.sarvam.ai/translate', {
      method: 'POST',
      headers: {
        'api-subscription-key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        input: text,
        source_language_code: srcLang,
        target_language_code: 'en-IN',
        mode: 'formal'
      })
    });

    const data = await sarvamRes.json();

    if (!sarvamRes.ok) {
      console.error('Sarvam Translate Error:', data);
      return res.status(sarvamRes.status).json({ error: 'Translation failed', fallback: true });
    }

    return res.json({
      translatedText: data.translated_text || text,
      sourceLanguageCode: srcLang
    });
  } catch (error) {
    console.error('Translation Error:', error);
    res.status(500).json({ error: 'Internal translation error', fallback: true });
  }
});

// POST /api/analyze-triage - OpenRouter LLM Voice Triage Engine
app.post('/api/analyze-triage', requireAuth, async (req, res) => {
  try {
    const { text, language } = req.body;
    if (!text) {
      return res.status(400).json({ error: 'Speech text payload is required.' });
    }

    const triageAnalysis = await analyzeSpokenTriage({ text, language });
    return res.json(triageAnalysis);
  } catch (error) {
    console.error('Speech Triage Analysis Error:', error);
    res.status(500).json({ error: 'Internal triage analysis error' });
  }
});

// GET /api/health - Server & DB status check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    database: isMongoConnected ? 'MongoDB Connected' : 'JSON Local Storage Active'
  });
});

// Serve static frontend files in production if built
const frontendBuildPath = path.join(__dirname, '../frontend/dist');
if (fs.existsSync(frontendBuildPath)) {
  app.use(express.static(frontendBuildPath));
  app.get('/{*splat}', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: 'API endpoint not found' });
    }
    res.sendFile(path.join(frontendBuildPath, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.status(200).json({
      status: "online",
      message: "ASHA Mitra API Server is running successfully. If you are looking for the frontend interface, please visit your deployed frontend URL.",
      endpoints: {
        health: "/api/health",
        patients: "/api/patients",
        triage: "/api/triage"
      }
    });
  });
}

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`Backend server running on http://localhost:${PORT}`);
  });
}

module.exports = app;

