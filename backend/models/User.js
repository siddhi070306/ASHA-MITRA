const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  phone: {
    type: String,
    required: true,
    unique: true,
    trim: true
  },
  password: {
    type: String,
    required: false,
    select: false
  },
  googleId: {
    type: String,
    unique: true,
    sparse: true,
    trim: true
  },
  email: {
    type: String,
    unique: true,
    sparse: true,
    trim: true,
    lowercase: true
  },
  failedLoginAttempts: {
    type: Number,
    default: 0
  },
  lockUntil: {
    type: Date,
    default: null
  },
  passwordChangedAt: {
    type: Date,
    default: null
  },
  resetOtpHash: {
    type: String,
    select: false,
    default: null
  },
  resetOtpExpires: {
    type: Date,
    select: false,
    default: null
  },
  resetOtpAttempts: {
    type: Number,
    select: false,
    default: 0
  },
  resetOtpRequestedAt: {
    type: Date,
    select: false,
    default: null
  },
  role: {
    type: String,
    enum: ['ASHA Worker', 'Doctor'],
    default: 'ASHA Worker'
  },
  location: {
    type: String,
    required: true,
    trim: true
  },
  coordinates: {
    latitude: Number,
    longitude: Number
  },
  // GeoJSON Location for MongoDB 2dsphere spatial queries
  geoLocation: {
    type: {
      type: String,
      enum: ['Point'],
      default: 'Point'
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      default: [80.3500, 23.8000]
    }
  }
}, {
  timestamps: true
});

// Create 2dsphere spatial index on geoLocation
userSchema.index({ geoLocation: '2dsphere' });

module.exports = mongoose.model('User', userSchema);
