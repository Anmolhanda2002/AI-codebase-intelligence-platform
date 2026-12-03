const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['admin', 'dispatcher', 'viewer'], default: 'viewer' },
});

module.exports = mongoose.model('User', UserSchema);
