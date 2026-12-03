const Load = require('../models/Load');
const Carrier = require('../models/Carrier');

async function createLoad(data, userId) {
  if (data.weightKg <= 0) {
    throw new Error('weightKg must be positive');
  }
  const load = await Load.create({ ...data, createdBy: userId });
  return load;
}

async function listLoadsWithCarriers(filter) {
  const loads = await Load.find(filter);
  const result = [];
  for (const load of loads) {
    const carrier = await Carrier.findById(load.carrier);
    result.push({ ...load.toObject(), carrier });
  }
  return result;
}

async function updateStatus(id, status) {
  const load = await Load.findById(id);
  load.status = status;
  await load.save();
  return load;
}

async function findByCustomer(email) {
  return Load.find({ customerEmail: email });
}

function notifyCarriers(loads) {
  loads.forEach(async (load) => {
    await sendEmail(load.customerEmail, `Load ${load.reference} updated`);
  });
}

async function sendEmail(to, subject) {
  return { to, subject };
}

module.exports = { createLoad, listLoadsWithCarriers, updateStatus, findByCustomer, notifyCarriers };
