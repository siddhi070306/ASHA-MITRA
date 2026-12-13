import React, { useState, useEffect, useRef } from 'react';
import { 
  Activity, Home, Users, History as HistoryIcon, LogOut, ChevronRight, X, AlertCircle, CheckCircle2, AlertTriangle, Sparkles, ExternalLink, Phone, MapPin, Globe, ChevronDown
} from 'lucide-react';
import Login from './components/Login';
import Dashboard from './components/Dashboard';
import Patients from './components/Patients';
import AddPatient from './components/AddPatient';
import History from './components/History';
import ANMDashboard from './components/ANMDashboard';
import VoiceTriageModal from './components/VoiceTriageModal';
import DoctorDashboard from './components/DoctorDashboard';
import HospitalsMap from './components/HospitalsMap';
import LandingSplash from './components/LandingSplash';
import { getNearbyHospitals, registerDynamicVillage, reverseGeocode } from './utils/hospitals';
import { useLanguage } from './context/LanguageContext';
import { formatDateTime } from './utils/dateUtils';
import './App.css';
import { API_BASE_URL } from './config';
import { authFetch } from './utils/authFetch';



function App() {
  const { language, setLanguage, t } = useLanguage();
  const selectedLanguage = language;
  const setSelectedLanguage = setLanguage;

  // Site initial 2-second splash screen state
  const [showSplash, setShowSplash] = useState(true);

  // Authentication & User state
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [user, setUser] = useState(() => {
    try {
      const token = localStorage.getItem('token');
      const saved = localStorage.getItem('asha_user');
      localStorage.removeItem('asha_registered_users');
      if (!saved || !token || token.startsWith('offline-token-')) {
        localStorage.removeItem('asha_user');
        localStorage.removeItem('token');
        return null;
      }
      const parsed = JSON.parse(saved);
      if (parsed && parsed.password) {
        delete parsed.password;
        localStorage.setItem('asha_user', JSON.stringify(parsed));
      }
      return parsed;
    } catch {
      return null;
    }
  });

  // User Real-time Geolocation Coordinates & Manual Lock State
  const [isLocationManual, setIsLocationManual] = useState(() => {
    return localStorage.getItem('asha_location_manual') === 'true';
  });

  const [userCoords, setUserCoords] = useState(() => {
    const saved = localStorage.getItem('asha_user_coords');
    if (saved) return JSON.parse(saved);
    const savedUser = localStorage.getItem('asha_user');
    return savedUser ? JSON.parse(savedUser).coordinates : null;
  });

  const [userLocationName, setUserLocationName] = useState(() => {
    const saved = localStorage.getItem('asha_user_location');
    if (saved) return saved;
    const savedUser = localStorage.getItem('asha_user');
    return savedUser ? JSON.parse(savedUser).location || 'Locating...' : 'Locating...';
  });

  // Global UI State
  const [currentView, setCurrentView] = useState('home'); // home, patients, add-patient, history
  const [toast, setToast] = useState(null);

  // Data State scoped per logged-in user ID
  const [patients, setPatients] = useState(() => {
    try {
      localStorage.removeItem('asha_patients');
      const savedUser = localStorage.getItem('asha_user');
      const parsedUser = savedUser ? JSON.parse(savedUser) : null;
      const key = parsedUser?.id ? `asha_patients_${parsedUser.id}` : null;
      if (!key) return [];
      const saved = localStorage.getItem(key);
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [triageHistory, setTriageHistory] = useState(() => {
    try {
      localStorage.removeItem('asha_triage_history');
      const savedUser = localStorage.getItem('asha_user');
      const parsedUser = savedUser ? JSON.parse(savedUser) : null;
      const key = parsedUser?.id ? `asha_triage_history_${parsedUser.id}` : null;
      if (!key) return [];
      const saved = localStorage.getItem(key);
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  // Search & Modal State
  const [selectedHistoryItem, setSelectedHistoryItem] = useState(null); // Detail modal for triage
  const [isTriageModalOpen, setIsTriageModalOpen] = useState(false);
  const [triagePatient, setTriagePatient] = useState(null);

  // Sync to user-scoped LocalStorage
  useEffect(() => {
    if (user?.id) {
      localStorage.setItem(`asha_patients_${user.id}`, JSON.stringify(patients));
    }
  }, [patients, user?.id]);

  useEffect(() => {
    if (user?.id) {
      localStorage.setItem(`asha_triage_history_${user.id}`, JSON.stringify(triageHistory));
    }
  }, [triageHistory, user?.id]);

  const lastGeocodedCoordsRef = useRef(null);

  // Request browser location permission & continuously geocode to human-readable area name
  useEffect(() => {
    let watchId = null;
    if (user) {
      if (navigator.geolocation) {
        watchId = navigator.geolocation.watchPosition(
          (position) => {
            if (isLocationManualRef.current) {
              console.log("Real-time location watch update ignored (Manual override locked)");
              return;
            }
            const { latitude, longitude } = position.coords;
            setUserCoords({ latitude, longitude });
            console.log("Real-time location updated:", latitude, longitude);

            // Fetch human-readable village/city name when coordinates change significantly (~100m)
            const shiftThreshold = 0.001;
            const lastCoords = lastGeocodedCoordsRef.current;
            if (!lastCoords || 
                Math.abs(latitude - lastCoords.latitude) > shiftThreshold || 
                Math.abs(longitude - lastCoords.longitude) > shiftThreshold) {
              
              lastGeocodedCoordsRef.current = { latitude, longitude };
              reverseGeocode(latitude, longitude).then(areaName => {
                if (areaName) {
                  setUserLocationName(areaName);
                  // Register the resolved area name dynamically into ROAD_GRAPH
                  registerDynamicVillage(areaName, latitude, longitude);
                }
              });
            }
          },
          (error) => {
            console.warn("Real-time location watch error:", error);
            if (isLocationManualRef.current) return;
            if (user.coordinates) {
              setUserCoords(user.coordinates);
              setUserLocationName(user.location || 'Locked Location');
            }
          },
          { enableHighAccuracy: true, maximumAge: 10000, timeout: 10000 }
        );
      } else if (user.coordinates) {
        setUserCoords(user.coordinates);
        setUserLocationName(user.location || 'Locked Location');
      }
    } else {
      setUserCoords(null);
      setUserLocationName('Locating...');
      lastGeocodedCoordsRef.current = null;
    }

    return () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, [user]);

  // Restore dynamic villages on mount
  useEffect(() => {
    const savedVillages = JSON.parse(localStorage.getItem('asha_dynamic_villages') || '[]');
    savedVillages.forEach(v => {
      registerDynamicVillage(v.name, v.lat, v.lng);
    });
  }, []);

  const isLocationManualRef = useRef(isLocationManual);
  useEffect(() => {
    isLocationManualRef.current = isLocationManual;
  }, [isLocationManual]);

  const updateLocation = (coords, name, manual = false) => {
    if (coords) {
      setUserCoords(coords);
      localStorage.setItem('asha_user_coords', JSON.stringify(coords));
    }
    if (name) {
      setUserLocationName(name);
      localStorage.setItem('asha_user_location', name);
    }
    if (manual) {
      setIsLocationManual(true);
      localStorage.setItem('asha_location_manual', 'true');
    }
  };

  const resetToAutoGps = () => {
    setIsLocationManual(false);
    localStorage.removeItem('asha_location_manual');
    localStorage.removeItem('asha_user_coords');
    localStorage.removeItem('asha_user_location');
    
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          setUserCoords({ latitude, longitude });
          reverseGeocode(latitude, longitude).then(name => {
            if (name) setUserLocationName(name);
          });
        },
        (error) => {
          console.warn("Reset GPS failed, falling back to profile location:", error);
          if (user?.coordinates) {
            setUserCoords(user.coordinates);
            setUserLocationName(user.location || 'Locked Location');
          }
        },
        { enableHighAccuracy: true }
      );
    }
  };

  const handleRegister = async (newUserData) => {
    setError(null);
    setLoading(true);

    const cleanPhone = newUserData.phone ? newUserData.phone.trim().replace(/[\s-]/g, '') : '';
    const cleanEmail = newUserData.email ? newUserData.email.trim().toLowerCase() : '';
    const cleanPass = newUserData.password ? newUserData.password.trim() : '';
    const cleanedData = { ...newUserData, phone: cleanPhone, email: cleanEmail, password: cleanPass };

    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanedData),
      });

      let data = {};
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      } else {
        const text = await response.text();
        console.warn('Server non-JSON registration response:', response.status, text);
        data = { error: `Server response error (${response.status})` };
      }

      if (!response.ok) {
        throw new Error(data.error || 'Registration failed');
      }

      const registeredUser = { ...(data.user || {}) };
      delete registeredUser.password;

      if (registeredUser.coordinates) {
        registerDynamicVillage(registeredUser.location, registeredUser.coordinates.latitude, registeredUser.coordinates.longitude);
        updateLocation(registeredUser.coordinates, registeredUser.location, true);
      }

      setUser(registeredUser);
      localStorage.setItem('token', data.token);
      localStorage.setItem('asha_user', JSON.stringify(registeredUser));
      showToast(data.message || 'Account registered successfully!');
    } catch (err) {
      setError(err.message || 'Registration failed. Please check your connection and try again.');
      throw err;
    } finally {
      setLoading(false);
    }
  };

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3000);
  };

  const handleLogin = async (e, overridePhone = null, overridePass = null) => {
    if (e && e.preventDefault) e.preventDefault();
    const targetPhone = overridePhone || phone;
    const targetPass = overridePass || password;

    const cleanPhone = targetPhone ? targetPhone.trim().replace(/[\s-]/g, '') : '';
    const cleanPass = targetPass ? targetPass.trim() : '';

    if (!cleanPhone || !cleanPass) {
      setError('Please enter both phone number and password');
      return;
    }

    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setError('Please enter a valid 10-digit mobile number starting with 6, 7, 8, or 9');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch(`${API_BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ phone: cleanPhone, password: cleanPass }),
      });

      let data = {};
      const contentType = response.headers.get('content-type');
      if (contentType && contentType.includes('application/json')) {
        data = await response.json();
      } else {
        const text = await response.text();
        console.warn('Server non-JSON login response:', response.status, text);
        data = { error: `Server connection error (${response.status})` };
      }

      if (!response.ok) {
        throw new Error(data.error || 'Login failed. Please check your credentials.');
      }

      const loggedInUser = { ...(data.user || {}) };
      delete loggedInUser.password;

      setUser(loggedInUser);
      localStorage.setItem('token', data.token);
      localStorage.setItem('asha_user', JSON.stringify(loggedInUser));

      if (loggedInUser.coordinates) {
        registerDynamicVillage(loggedInUser.location, loggedInUser.coordinates.latitude, loggedInUser.coordinates.longitude);
        updateLocation(loggedInUser.coordinates, loggedInUser.location, true);
      }
      showToast(`Welcome back, ${loggedInUser.name}!`);
    } catch (err) {
      setError(err.message || 'Unable to sign in. Please verify your credentials and server connection.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLoginSuccess = (userData, token) => {
    const cleanUser = { ...(userData || {}) };
    delete cleanUser.password;
    setUser(cleanUser);
    localStorage.setItem('token', token);
    localStorage.setItem('asha_user', JSON.stringify(cleanUser));

    if (cleanUser.coordinates) {
      registerDynamicVillage(cleanUser.location, cleanUser.coordinates.latitude, cleanUser.coordinates.longitude);
      updateLocation(cleanUser.coordinates, cleanUser.location, true);
    }
    showToast('Logged in successfully via Google!');
  };

  const handleLogout = (reasonMessage = null) => {
    setUser(null);
    setPhone('');
    setPassword('');
    setPatients([]);
    setTriageHistory([]);
    setSelectedHistoryItem(null);
    setCurrentView('home');
    localStorage.removeItem('token');
    localStorage.removeItem('asha_user');
    showToast(typeof reasonMessage === 'string' ? reasonMessage : 'Signed out successfully.', typeof reasonMessage === 'string' ? 'error' : 'success');
  };

  useEffect(() => {
    const onUnauthorized = () => {
      handleLogout('Session expired. Please sign in again.');
    };
    window.addEventListener('asha-unauthorized', onUnauthorized);
    return () => window.removeEventListener('asha-unauthorized', onUnauthorized);
  }, []);

  // Fetch authoritative Patients & Triage History from Backend for the current account,
  // and keep ASHA & Doctor dashboards synced on view switches, focus, and polling.
  const syncAccountData = async (activeUserId) => {
    if (!activeUserId) return;
    try {
      const [patientsRes, triageRes] = await Promise.all([
        authFetch('/api/patients'),
        authFetch('/api/triage')
      ]);

      if (patientsRes.ok) {
        const patientsData = await patientsRes.json();
        if (Array.isArray(patientsData)) {
          setPatients(patientsData);
        }
      }

      if (triageRes.ok) {
        const triageData = await triageRes.json();
        if (Array.isArray(triageData)) {
          setTriageHistory(triageData);
        }
      }
    } catch (err) {
      console.warn('Could not sync records from backend, using cached data:', err);
    }
  };

  useEffect(() => {
    if (!user?.id) {
      setPatients([]);
      setTriageHistory([]);
      return;
    }

    // Load user-scoped cache immediately while fresh server data loads
    try {
      const cachedPatients = JSON.parse(localStorage.getItem(`asha_patients_${user.id}`) || '[]');
      const cachedTriages = JSON.parse(localStorage.getItem(`asha_triage_history_${user.id}`) || '[]');
      setPatients(Array.isArray(cachedPatients) ? cachedPatients : []);
      setTriageHistory(Array.isArray(cachedTriages) ? cachedTriages : []);
    } catch {
      setPatients([]);
      setTriageHistory([]);
    }

    syncAccountData(user.id);

    authFetch('/api/auth/me')
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (data.user) {
          setUser(prev => {
            if (!prev || String(prev.id) !== String(data.user.id)) return prev;
            const merged = { ...prev, ...data.user };
            localStorage.setItem('asha_user', JSON.stringify(merged));
            return merged;
          });
        }
      })
      .catch(() => {});

    const onFocus = () => syncAccountData(user.id);
    window.addEventListener('focus', onFocus);
    const intervalId = setInterval(() => syncAccountData(user.id), 15000);

    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(intervalId);
    };
  }, [user?.id]);

  const handleAddPatient = async (patientData, andStartTriage) => {
    const payload = {
      ...patientData,
      name: (patientData.name || '').trim(),
      village: (patientData.village || '').trim() || userLocationName || user?.location || 'Active Sector',
      phone: (patientData.phone || '').trim() || 'Not provided',
      createdBy: user?.id
    };

    try {
      const response = await authFetch('/api/patients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast(data.error || 'Failed to register patient in database.', 'error');
        return;
      }

      setPatients(prev => [data, ...prev.filter(p => (p.id || p._id) !== (data.id || data._id))]);
      showToast('Patient registered and saved to database!');

      if (andStartTriage) {
        setTriagePatient(data);
        setIsTriageModalOpen(true);
      } else {
        setCurrentView('patients');
      }
    } catch (err) {
      console.error('Backend patient save failed:', err);
      showToast('Network error: could not save patient to database.', 'error');
    }
  };

  const handleSaveTriage = async (triageData) => {
    const payload = {
      ashaName: user.name,
      resolved: false,
      ...triageData
    };

    try {
      const response = await authFetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast(data.error || 'Failed to save triage record to database.', 'error');
        return;
      }

      setTriageHistory(prev => [data, ...prev.filter(t => (t.id || t._id) !== (data.id || data._id))]);
      showToast('Triage assessment saved and sent to Doctor Dashboard!');
      setCurrentView('history');
    } catch (err) {
      console.error('Backend triage save failed:', err);
      showToast('Network error: could not save triage to database.', 'error');
    }
  };

  const handleLinkDoctor = async ({ assignedDoctorId, doctorCode }) => {
    try {
      const response = await authFetch('/api/asha/link-doctor', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignedDoctorId: assignedDoctorId || undefined,
          doctorCode: doctorCode || undefined
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast(data.error || 'Could not link to Area Doctor.', 'error');
        return false;
      }
      if (data.user) {
        setUser(data.user);
        localStorage.setItem('asha_user', JSON.stringify(data.user));
      }
      showToast(data.message || 'Area Doctor linked successfully!');
      await syncAccountData(user?.id);
      return true;
    } catch (err) {
      console.error('Link doctor failed:', err);
      showToast('Network error while linking Area Doctor.', 'error');
      return false;
    }
  };

  const handleResolveTriage = (triageId) => {
    setTriageHistory(prev => prev.map(t => (t.id === triageId || t._id === triageId) ? { ...t, resolved: true } : t));
    showToast('Critical triage alert acknowledged & resolved.');
  };

  const handleVerifyTriage = async (triageId, verificationData) => {
    try {
      const response = await authFetch(`/api/triage/${triageId}/verify`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(verificationData)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast(data.error || 'Failed to save verification to database.', 'error');
        return;
      }

      setTriageHistory(prev => prev.map(t => (t.id === triageId || t._id === triageId) ? data : t));
      showToast('Triage verified and saved! ASHA worker will see it on their dashboard.');
    } catch (err) {
      console.error('Backend verification call failed:', err);
      showToast('Network error: could not save verification to database.', 'error');
    }
  };

  // Role Checks & Stats Counters (2 Roles: ASHA Worker vs Doctor)
  const isASHA = user?.role === 'ASHA Worker' || user?.role === 'ASHA';
  const isDoctor = !isASHA;

  const displayHistory = isASHA
    ? triageHistory.filter(t => (t.ashaId && user?.id ? String(t.ashaId) === String(user.id) : t.ashaName === user.name))
    : triageHistory;

  const triagesTodayCount = displayHistory.length;
  const redAlertsCount = displayHistory.filter(t => t.urgency === 'Red' && !t.resolved).length;
  const totalTriagesCount = displayHistory.length;

  if (!user) {
    return (
      <>
        {showSplash && <LandingSplash onComplete={() => setShowSplash(false)} />}
        <Login 
          phone={phone}
          setPhone={setPhone}
          password={password}
          setPassword={setPassword}
          loading={loading}
          error={error}
          handleLogin={handleLogin}
          selectedLanguage={selectedLanguage}
          setSelectedLanguage={setSelectedLanguage}
          handleRegister={handleRegister}
          handleGoogleLoginSuccess={handleGoogleLoginSuccess}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row bg-[#FDFBF7] dotted-bg font-sans text-slate-800">
      {showSplash && <LandingSplash onComplete={() => setShowSplash(false)} />}
      
      {/* Toast Alert Notification */}
      {toast && (
        <div className={`fixed top-4 right-4 z-[60] flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border text-sm font-semibold transition-all duration-300 transform translate-y-0 ${
          toast.type === 'error' 
            ? 'bg-red-50 border-red-200 text-red-700' 
            : 'bg-green-50 border-green-200 text-green-700'
        }`}>
          {toast.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
          {toast.message}
        </div>
      )}

      {/* Responsive Sidebar for desktop layout */}
      <aside className="hidden md:flex md:w-64 bg-[#0A2540] text-white flex-col justify-between shrink-0 h-screen sticky top-0 p-5 z-20 shadow-xl">
        <div className="space-y-8">
          {/* Logo */}
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center border border-white/5">
              <Activity className="w-5 h-5 text-[#E07A5F]" />
            </div>
            <div>
              <div className="font-heading font-black text-lg text-white">{t('app_title')}</div>
              <div className="text-[8px] tracking-[0.15em] uppercase text-[#E07A5F] font-bold">{t('subtitle')}</div>
            </div>
          </div>

          {/* Language Selector */}
          <div className="relative">
            <Globe className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <select 
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="appearance-none w-full pl-9 pr-8 py-2 text-sm rounded-xl border border-white/10 bg-white/5 font-semibold text-white focus:outline-none focus:border-[#E07A5F] cursor-pointer hover:bg-white/10 transition-colors"
            >
              <option value="en" className="bg-[#0A2540] text-white">English · English</option>
              <option value="hi" className="bg-[#0A2540] text-white">हिन्दी · Hindi</option>
              <option value="mr" className="bg-[#0A2540] text-white">मराठी · Marathi</option>
              <option value="bn" className="bg-[#0A2540] text-white">বাংলা · Bengali</option>
              <option value="ta" className="bg-[#0A2540] text-white">தமிழ் · Tamil</option>
              <option value="te" className="bg-[#0A2540] text-white">తెలుగు · Telugu</option>
              <option value="gu" className="bg-[#0A2540] text-white">ગુજરાતી · Gujarati</option>
              <option value="kn" className="bg-[#0A2540] text-white">ಕನ್ನಡ · Kannada</option>
              <option value="ml" className="bg-[#0A2540] text-white">മലയാളം · Malayalam</option>
              <option value="pa" className="bg-[#0A2540] text-white">ਪੰਜਾਬੀ · Punjabi</option>
              <option value="or" className="bg-[#0A2540] text-white">ଓଡ଼ିଆ · Odia</option>
              <option value="ur" className="bg-[#0A2540] text-white">اردو · Urdu</option>
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
          </div>

          {/* Navigation Links */}
          <nav className="space-y-1">
            {isASHA ? (
              <>
                <button 
                  onClick={() => setCurrentView('home')}
                  className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl text-sm font-semibold transition-all ${
                    currentView === 'home' 
                      ? 'bg-[#123152] text-white shadow-inner font-bold' 
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Home className="w-5 h-5" />
                    {t('home')}
                  </span>
                  {currentView === 'home' && <ChevronRight className="w-4 h-4 text-[#E07A5F]" />}
                </button>

                <button 
                  onClick={() => setCurrentView('patients')}
                  className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl text-sm font-semibold transition-all ${
                    currentView === 'patients' || currentView === 'add-patient'
                      ? 'bg-[#123152] text-white shadow-inner font-bold' 
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Users className="w-5 h-5" />
                    {t('patients')}
                  </span>
                  {(currentView === 'patients' || currentView === 'add-patient') && <ChevronRight className="w-4 h-4 text-[#E07A5F]" />}
                </button>

                <button 
                  onClick={() => setCurrentView('history')}
                  className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl text-sm font-semibold transition-all ${
                    currentView === 'history' 
                      ? 'bg-[#123152] text-white shadow-inner font-bold' 
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <HistoryIcon className="w-5 h-5" />
                    {t('history')}
                  </span>
                  {currentView === 'history' && <ChevronRight className="w-4 h-4 text-[#E07A5F]" />}
                </button>

                <button 
                  onClick={() => setCurrentView('map')}
                  className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl text-sm font-semibold transition-all ${
                    currentView === 'map' 
                      ? 'bg-[#123152] text-white shadow-inner font-bold' 
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <MapPin className="w-5 h-5 text-[#E07A5F]" />
                    {t('locate_hospitals')}
                  </span>
                  {currentView === 'map' && <ChevronRight className="w-4 h-4 text-[#E07A5F]" />}
                </button>
              </>
            ) : (
              /* Doctor Workspace Sidebar Link */
              <button 
                onClick={() => setCurrentView('home')}
                className={`w-full flex items-center justify-between px-4 py-3.5 rounded-xl text-sm font-semibold transition-all bg-[#123152] text-white font-bold`}
              >
                <span className="flex items-center gap-3">
                  <Home className="w-5 h-5 text-[#E07A5F]" />
                  Doctor Verification Dashboard
                </span>
                <ChevronRight className="w-4 h-4 text-[#E07A5F]" />
              </button>
            )}
          </nav>
        </div>

        {/* User Card at Sidebar Bottom */}
        <div className="space-y-3 pt-4 border-t border-white/10 shrink-0">
          <div>
            <div className="font-bold text-sm text-white">{user.name}</div>
            <div className="text-[10px] uppercase text-[#E07A5F] font-extrabold tracking-wider">
              {isASHA ? 'ASHA WORKER' : 'DOCTOR / MEDICAL OFFICER'} · {user.location}
            </div>
          </div>
          <button 
            onClick={handleLogout}
            className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center gap-2 text-xs font-bold text-white/80 hover:text-white transition-colors"
          >
            <LogOut className="w-4 h-4 text-[#E07A5F]" />
            {t('logout')}
          </button>
        </div>
      </aside>

      {/* Mobile Header (Sticky) */}
      <header className="md:hidden bg-[#0A2540] text-white px-5 py-4 flex items-center justify-between sticky top-0 z-30 shadow-md">
        <div className="flex items-center gap-2">
          <Activity className="w-5 h-5 text-[#E07A5F]" />
          <span className="font-heading font-extrabold text-md">{t('app_title')}</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative">
            <Globe className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
            <select 
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="appearance-none pl-8 pr-6 py-1.5 text-xs rounded-lg border border-white/10 bg-white/5 font-semibold text-white focus:outline-none cursor-pointer"
            >
              <option value="en" className="bg-[#0A2540] text-white">EN</option>
              <option value="hi" className="bg-[#0A2540] text-white">हिन्दी</option>
              <option value="mr" className="bg-[#0A2540] text-white">मराठी</option>
              <option value="bn" className="bg-[#0A2540] text-white">বাংলা</option>
              <option value="ta" className="bg-[#0A2540] text-white">தமிழ்</option>
              <option value="te" className="bg-[#0A2540] text-white">తెలుగు</option>
              <option value="gu" className="bg-[#0A2540] text-white">ગુજરાતી</option>
              <option value="kn" className="bg-[#0A2540] text-white">ಕನ್ನಡ</option>
              <option value="ml" className="bg-[#0A2540] text-white">മലയാളം</option>
              <option value="pa" className="bg-[#0A2540] text-white">ਪੰਜਾਬੀ</option>
              <option value="or" className="bg-[#0A2540] text-white">ଓଡ଼ିଆ</option>
              <option value="ur" className="bg-[#0A2540] text-white">اردو</option>
            </select>
          </div>
          <div className="text-right flex flex-col items-end">
            <span className="text-xs font-bold text-slate-300 block">{user.name}</span>
            <span className="text-[9px] uppercase text-[#E07A5F] font-black">{user.location}</span>
          </div>
        </div>
      </header>

      {/* Responsive Workspace Content Area */}
      <main className="flex-grow p-4 md:p-8 overflow-y-auto max-h-screen pb-24 md:pb-8">
        
        {/* Breadcrumb Workspace Segment */}
        <div className="mb-2">
          <span className="text-[10px] font-black tracking-[0.25em] uppercase text-[#E07A5F]">
            {isASHA ? t('workspace') : t('doctor_workspace_title')}
          </span>
        </div>

        {isASHA ? (
          /* ASHA Worker Render Mode */
          <>
            {currentView === 'home' && (
              <Dashboard 
                user={user}
                userCoords={userCoords}
                onLinkDoctor={handleLinkDoctor}
                patientsCount={patients.length}
                triagesTodayCount={triagesTodayCount}
                redAlertsCount={redAlertsCount}
                totalTriagesCount={totalTriagesCount}
                triageHistory={displayHistory}
                setCurrentView={setCurrentView}
                setTriagePatient={setTriagePatient}
                setIsTriageModalOpen={setIsTriageModalOpen}
                setSelectedHistoryItem={setSelectedHistoryItem}
              />
            )}

            {currentView === 'patients' && (
              <Patients 
                patients={patients}
                setCurrentView={setCurrentView}
                setTriagePatient={setTriagePatient}
                setIsTriageModalOpen={setIsTriageModalOpen}
              />
            )}

            {currentView === 'add-patient' && (
              <AddPatient 
                handleAddPatient={handleAddPatient}
              />
            )}

            {currentView === 'history' && (
              <History 
                triageHistory={displayHistory}
                setSelectedHistoryItem={setSelectedHistoryItem}
              />
            )}

            {currentView === 'map' && (
              <HospitalsMap 
                userCoords={userCoords}
                userLocationName={userLocationName}
                setUserCoords={updateLocation}
                setUserLocationName={setUserLocationName}
                isLocationManual={isLocationManual}
                resetToAutoGps={resetToAutoGps}
                onBack={() => setCurrentView('home')}
              />
            )}
          </>
        ) : (
          /* Doctor Render Mode */
          <DoctorDashboard 
            user={user}
            patients={patients}
            triageHistory={triageHistory}
            onVerifyTriage={handleVerifyTriage}
            setSelectedHistoryItem={setSelectedHistoryItem}
          />
        )}
      </main>

      {/* Mobile Sticky Bottom Tab Bar Navigation (ASHA Workers only) */}
      {isASHA && (
        <footer className="md:hidden fixed bottom-0 left-0 right-0 bg-[#0A2540] text-white border-t border-white/5 flex items-center justify-around py-2.5 px-3 z-40 shadow-[0_-4px_10px_rgba(0,0,0,0.15)]">
          <button 
            onClick={() => setCurrentView('home')}
            className={`flex flex-col items-center justify-center p-1.5 transition-colors ${
              currentView === 'home' ? 'text-[#E07A5F]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('home')}</span>
          </button>

          <button 
            onClick={() => setCurrentView('patients')}
            className={`flex flex-col items-center justify-center p-1.5 transition-colors ${
              currentView === 'patients' || currentView === 'add-patient' ? 'text-[#E07A5F]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <Users className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('patients')}</span>
          </button>

          <button 
            onClick={() => setCurrentView('history')}
            className={`flex flex-col items-center justify-center p-1.5 transition-colors ${
              currentView === 'history' ? 'text-[#E07A5F]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <HistoryIcon className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('history')}</span>
          </button>

          <button 
            onClick={() => setCurrentView('map')}
            className={`flex flex-col items-center justify-center p-1.5 transition-colors ${
              currentView === 'map' ? 'text-[#E07A5F]' : 'text-slate-400 hover:text-white'
            }`}
          >
            <MapPin className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('locate_hospitals').split(' ')[0]}</span>
          </button>

          <button 
            onClick={handleLogout}
            className="flex flex-col items-center justify-center p-1.5 text-slate-400 hover:text-white transition-colors"
          >
            <LogOut className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('logout')}</span>
          </button>
        </footer>
      )}

      {/* ANM Mobile Sticky Bottom Log Out Bar */}
      {!isASHA && (
        <footer className="md:hidden fixed bottom-0 left-0 right-0 bg-[#0A2540] text-white border-t border-white/5 flex items-center justify-around py-2.5 px-3 z-40 shadow-[0_-4px_10px_rgba(0,0,0,0.15)]">
          <button 
            onClick={() => setCurrentView('home')}
            className="flex flex-col items-center justify-center p-1.5 text-[#E07A5F]"
          >
            <Home className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('cluster_dashboard').split(' ')[0]}</span>
          </button>
          
          <button 
            onClick={handleLogout}
            className="flex flex-col items-center justify-center p-1.5 text-slate-400 hover:text-white transition-colors"
          >
            <LogOut className="w-5 h-5" />
            <span className="text-[10px] font-bold mt-1">{t('logout')}</span>
          </button>
        </footer>
      )}

      {/* Voice Triage Session Modal Overlay component */}
      <VoiceTriageModal 
        isOpen={isTriageModalOpen}
        onClose={() => {
          setIsTriageModalOpen(false);
          setTriagePatient(null);
        }}
        patient={triagePatient}
        onSaveTriage={handleSaveTriage}
        userCoords={userCoords}
        userLocationName={userLocationName}
        user={user}
        handleAddPatient={handleAddPatient}
      />

      {/* Triage Detail Inspector Dialog */}
      {selectedHistoryItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0A2540]/60 backdrop-blur-sm">
          <div className="bg-white rounded-3xl w-full max-w-xl overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 bg-[#0A2540] text-white flex justify-between items-center shrink-0">
              <div>
                <h3 className="font-heading font-extrabold text-lg">
                  {selectedHistoryItem.showExplorer ? t('polygon_explorer') : t('triage_summary')}
                </h3>
                <p className="text-xs text-white/70">{t('patient')}: <span className="font-semibold">{selectedHistoryItem.patientName}</span></p>
              </div>
              <button 
                onClick={() => setSelectedHistoryItem(null)} 
                className="p-1.5 rounded-full hover:bg-white/10 transition-colors text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {selectedHistoryItem.showExplorer ? (
                /* SIMPLIFIED SAFETY RECEIPT CARD VIEW */
                <div className="space-y-4 text-left">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#E07A5F]" />
                      Tamper-Proof Digital Verification
                    </span>
                    <span className="px-2 py-0.5 bg-green-100 text-green-800 text-[10px] font-black uppercase rounded">
                      {t('secured')}
                    </span>
                  </div>

                  <div className="space-y-3 font-mono text-xs text-slate-600">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 block uppercase font-sans">{t('tx_hash')}</span>
                      <span className="break-all text-slate-800 font-semibold select-all">{selectedHistoryItem.txHash}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 block uppercase font-sans">{t('block')}</span>
                        <span className="text-slate-800 font-bold">#{selectedHistoryItem.blockNumber}</span>
                      </div>
                      <div>
                        <span className="text-[10px] font-bold text-slate-400 block uppercase font-sans">Verification Status</span>
                        <span className="text-green-600 font-bold">✓ Verified & Protected</span>
                      </div>
                    </div>

                    <div>
                      <span className="text-[10px] font-bold text-slate-400 block uppercase font-sans">{t('data_hash')}</span>
                      <span className="break-all text-slate-800 font-semibold select-all">{selectedHistoryItem.dataHash}</span>
                    </div>

                    <div className="pt-2 border-t border-slate-100">
                      <span className="text-[10px] font-bold text-slate-400 block uppercase font-sans">Health Worker Reference</span>
                      <span className="text-slate-700 font-sans font-semibold">ASHA Worker: {selectedHistoryItem.ashaName || 'Sunita Devi'}</span>
                    </div>
                  </div>

                  <div className="p-4 bg-[#FDFBF7] border border-slate-200 rounded-2xl text-xs text-slate-500">
                    <p className="leading-relaxed">
                      💡 <b>How it works:</b> ASHA Mitra automatically creates a safe digital receipt for every patient record. This ensures patient records are protected from any changes or loss, giving ASHA workers and doctors a reliable, trustworthy record.
                    </p>
                  </div>
                </div>
              ) : (
                /* REGULAR TRIAGE DETAIL VIEW WITH ATTACHED BLOCKCHAIN EXPLORER TRIGGER */
                <div className="text-left space-y-5">
                  {/* Alert Level Box */}
                  <div className={`p-4 rounded-xl flex items-start gap-3 border ${
                    selectedHistoryItem.urgency === 'Red' 
                      ? 'bg-red-50 border-red-200 text-red-900' 
                      : selectedHistoryItem.urgency === 'Yellow'
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-green-50 border-green-200 text-green-900'
                  }`}>
                    {selectedHistoryItem.urgency === 'Red' && <AlertCircle className="w-6 h-6 text-red-600 shrink-0" />}
                    {selectedHistoryItem.urgency === 'Yellow' && <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0" />}
                    {selectedHistoryItem.urgency === 'Green' && <CheckCircle2 className="w-6 h-6 text-green-600 shrink-0" />}
                    
                    <div className="space-y-1">
                      <h4 className="font-extrabold text-sm uppercase tracking-wider">
                        {selectedHistoryItem.urgency} Urgency Classification
                      </h4>
                      <p className="text-xs leading-relaxed opacity-90 font-medium">
                        {selectedHistoryItem.advice}
                      </p>
                    </div>
                  </div>

                  {/* Doctor Verification Notice in Triage Detail Modal */}
                  {(selectedHistoryItem.doctorVerificationStatus === 'verified' || selectedHistoryItem.doctorVerificationStatus === 'modified') && (
                    <div className="bg-emerald-50 border-2 border-emerald-300 p-4 rounded-2xl space-y-1.5 shadow-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          Verified by {selectedHistoryItem.verifiedBy || 'Doctor'}
                        </span>
                        {selectedHistoryItem.doctorUrgency && selectedHistoryItem.doctorUrgency !== selectedHistoryItem.urgency && (
                          <span className="px-2 py-0.5 bg-emerald-600 text-white rounded text-[10px] font-black uppercase">
                            Urgency Updated to {selectedHistoryItem.doctorUrgency}
                          </span>
                        )}
                      </div>
                      {selectedHistoryItem.doctorMessage && (
                        <p className="text-xs text-emerald-950 font-bold bg-white/80 p-3 rounded-xl border border-emerald-200 leading-relaxed italic">
                          "{selectedHistoryItem.doctorMessage}"
                        </p>
                      )}
                    </div>
                  )}

                  {/* Red Alert Route Emergency Facilities Recommendation */}
                  {selectedHistoryItem.urgency === 'Red' && (
                    <div className="space-y-2.5 bg-red-50/50 p-4 rounded-2xl border border-red-100">
                      <h5 className="text-xs font-bold text-red-900 uppercase tracking-wider flex items-center gap-1.5">
                        <MapPin className="w-4 h-4 text-red-600" />
                        {t('nearby_emergency')}
                      </h5>
                      <div className="space-y-2">
                        {getNearbyHospitals(userCoords?.latitude || 28.6139, userCoords?.longitude || 77.2090).slice(0, 2).map((hosp, idx) => (
                          <div key={idx} className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between text-xs shadow-xs">
                            <div>
                              <span className="font-bold text-slate-800 block">{hosp.name}</span>
                              <span className="text-[10px] text-slate-500">{hosp.type} · {hosp.dist} km away</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <a 
                                href={`tel:${hosp.phone}`} 
                                className="p-1.5 bg-red-50 text-red-700 rounded-lg font-bold text-[10px] flex items-center gap-1 border border-red-100 hover:bg-red-100"
                              >
                                <Phone className="w-3 h-3" />
                                <span>Call</span>
                              </a>
                              <a 
                                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(hosp.name + ' ' + hosp.address)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="p-1.5 bg-slate-50 text-slate-600 rounded-lg font-bold text-[10px] flex items-center gap-1 border border-slate-200 hover:bg-slate-100"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>Map</span>
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Blockchain anchoring panel link */}
                  {selectedHistoryItem.txHash && (
                    <div className="bg-[#EBF4FF] border border-blue-100 rounded-xl p-3.5 flex items-center justify-between">
                      <div className="text-xs">
                        <span className="font-bold text-blue-900 flex items-center gap-1">
                          <Sparkles className="w-3.5 h-3.5 text-[#E07A5F]" />
                          {t('secured_polygon')}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono mt-0.5 block">ID: {selectedHistoryItem.txHash.substring(0, 16)}...</span>
                      </div>
                      <button 
                        onClick={() => setSelectedHistoryItem(prev => ({ ...prev, showExplorer: true }))}
                        className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-bold text-xs flex items-center gap-1 transition-colors shadow-sm"
                      >
                        {t('verify_on_chain')}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Patient Profile Snapshot */}
                  <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-100">
                    <div>
                      <span className="text-slate-400 block mb-0.5 font-bold uppercase tracking-wider">{t('patient')}</span>
                      <span className="font-semibold text-slate-800">{selectedHistoryItem.patientName} ({selectedHistoryItem.patientDetails})</span>
                    </div>
                    <div>
                      <span className="text-slate-400 block mb-0.5 font-bold uppercase tracking-wider">{t('village_label')}</span>
                      <span className="font-semibold text-slate-800">{selectedHistoryItem.village}</span>
                    </div>
                    <div className="mt-2">
                      <span className="text-slate-400 block mb-0.5 font-bold uppercase tracking-wider">{t('language_spoken_col')}</span>
                      <span className="font-semibold text-slate-800">{selectedHistoryItem.language}</span>
                    </div>
                    <div className="mt-2">
                      <span className="text-slate-400 block mb-0.5 font-bold uppercase tracking-wider">{t('date_time_col')}</span>
                      <span className="font-semibold text-slate-800">{formatDateTime(selectedHistoryItem.createdAt || selectedHistoryItem.date)}</span>
                    </div>
                  </div>

                  {/* Transcripts */}
                  <div className="space-y-3">
                    <div className="border-l-2 border-slate-200 pl-3">
                      <h5 className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{t('spoken_transcript')}</h5>
                      <p className="text-sm font-medium text-slate-700 italic mt-0.5">"{selectedHistoryItem.transcript}"</p>
                    </div>
                    <div className="border-l-2 border-[#E07A5F] pl-3">
                      <h5 className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{t('english_translation')}</h5>
                      <p className="text-sm font-medium text-slate-700 mt-0.5">"{selectedHistoryItem.translation}"</p>
                    </div>
                  </div>

                  {/* Doctor Verification & Message Section */}
                  {(selectedHistoryItem.doctorVerificationStatus === 'verified' || selectedHistoryItem.doctorVerificationStatus === 'modified') ? (
                    <div className="bg-emerald-50 border border-emerald-200 p-4 rounded-2xl space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-bold text-emerald-800 uppercase tracking-wider flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          Verified by {selectedHistoryItem.verifiedBy || 'Doctor'}
                        </span>
                        <span className="text-[10px] text-emerald-700 font-bold">
                          Confirmed: {selectedHistoryItem.doctorUrgency || selectedHistoryItem.urgency} Alert
                        </span>
                      </div>

                      {selectedHistoryItem.doctorMessage && (
                        <div>
                          <span className="text-[10px] font-extrabold text-emerald-800 uppercase block">Doctor's Direct Instructions to ASHA Worker:</span>
                          <p className="text-xs text-emerald-900 font-bold leading-relaxed bg-white/80 p-3 rounded-xl border border-emerald-200/60 mt-1 italic">
                            "{selectedHistoryItem.doctorMessage}"
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="bg-amber-50 border border-amber-200 p-3.5 rounded-2xl flex items-center justify-between">
                      <span className="text-xs font-bold text-amber-800 flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-600 animate-pulse" />
                        Pending Doctor Verification
                      </span>
                      <span className="text-[10px] text-amber-700 font-bold">Sent to Doctor Dashboard</span>
                    </div>
                  )}

                  {/* Extracted Symptoms */}
                  <div>
                    <h5 className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-2">{t('extracted_symptoms')}</h5>
                    <div className="flex flex-wrap gap-1.5">
                      {(selectedHistoryItem.doctorSymptoms && selectedHistoryItem.doctorSymptoms.length > 0 ? selectedHistoryItem.doctorSymptoms : selectedHistoryItem.symptoms || []).map((s, i) => (
                        <span key={i} className="text-xs px-2.5 py-1 bg-slate-100 text-[#0A2540] font-semibold rounded-md border border-slate-200">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-between shrink-0">
              {selectedHistoryItem.showExplorer ? (
                /* Return to triage detail details from explorer */
                <button 
                  onClick={() => setSelectedHistoryItem(prev => ({ ...prev, showExplorer: false }))}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl transition-colors"
                >
                  Back to Details
                </button>
              ) : (
                <div />
              )}
              
              <button 
                onClick={() => setSelectedHistoryItem(null)}
                className="px-5 py-2.5 bg-[#0A2540] hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition-colors shadow-sm"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}

export default App;
