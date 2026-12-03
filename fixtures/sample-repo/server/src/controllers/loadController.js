const loadService = require('../services/loadService');
const Load = require('../models/Load');

async function createLoad(req, res) {
  try {
    const load = await loadService.createLoad(req.body, req.user._id);
    res.status(201).json(load);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
}

async function listLoads(req, res) {
  const loads = await loadService.listLoadsWithCarriers(req.query);
  res.json(loads);
}

async function searchLoads(req, res) {
  const loads = await Load.find(req.body);
  res.json(loads);
}

async function updateLoadStatus(req, res) {
  const load = await loadService.updateStatus(req.params.id, req.body.status);
  res.json(load);
}

async function deleteLoad(req, res) {
  await Load.deleteOne({ _id: req.params.id });
  res.status(204).end();
}

module.exports = { createLoad, listLoads, searchLoads, updateLoadStatus, deleteLoad };
