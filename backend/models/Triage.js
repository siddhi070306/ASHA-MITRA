const mongoose = require('mongoose');

const triageSchema = new mongoose.Schema({
  patientId: String,
  patientName: {
    type: String,
    required: true
  },
  patientAge: Number,
  patientGender: String,
  patientDetails: String,
  village: String,
  ashaId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  ashaName: {
    type: String,
    required: true
  },
  assignedDoctorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
    index: true
  },
  areaCode: {
    type: String,
    trim: true,
    uppercase: true,
    default: '',
    index: true
  },
  language: String,
  transcript: String,
  translation: String,
  urgency: {
    type: String,
    enum: ['Red', 'Yellow', 'Green'],
    required: true
  },
  symptoms: [String],
  vitals: {
    type: Map,
    of: String
  },
  advice: String,
  audioUrl: String,
  resolved: {
    type: Boolean,
    default: false
  },
  doctorVerificationStatus: {
    type: String,
    enum: ['pending', 'verified', 'modified'],
    default: 'pending'
  },
  verifiedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  verifiedBy: String,
  verifiedAt: Date,
  doctorUrgency: String,
  doctorSymptoms: [String],
  doctorMessage: String,
  txHash: String,
  blockNumber: Number,
  dataHash: String,
  anchoredAt: Date,
  coordinates: {
    latitude: Number,
    longitude: Number
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('Triage', triageSchema);
