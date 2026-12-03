const mongoose = require('mongoose');

/** A freight load moved between two locations by a carrier. */
const LoadSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true },
    status: { type: String, enum: ['pending', 'in_transit', 'delivered', 'cancelled'], default: 'pending' },
    origin: { type: String, required: true },
    destination: { type: String, required: true },
    weightKg: { type: Number, required: true },
    carrier: { type: mongoose.Schema.Types.ObjectId, ref: 'Carrier' },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    customerEmail: String,
  },
  { timestamps: true }
);

LoadSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('Load', LoadSchema);
