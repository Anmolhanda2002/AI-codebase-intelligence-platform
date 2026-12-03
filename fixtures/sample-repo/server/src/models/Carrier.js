const mongoose = require('mongoose');

const CarrierSchema = new mongoose.Schema({
  name: { type: String, required: true },
  mcNumber: { type: String, required: true },
  active: { type: Boolean, default: true },
});

module.exports = mongoose.model('Carrier', CarrierSchema);
