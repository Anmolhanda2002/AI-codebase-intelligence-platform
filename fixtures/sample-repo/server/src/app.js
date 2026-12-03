const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const loadsRouter = require('./routes/loads');
const { readReport } = require('./utils/files');

const app = express();
app.use(cors({ origin: '*' }));
app.use(express.json());

app.use('/api/loads', loadsRouter);
app.get('/api/reports', readReport);

app.get('/health', (req, res) => res.json({ ok: true }));

mongoose.connect(process.env.MONGODB_URI).then(() => {
  app.listen(process.env.PORT || 3001);
});

module.exports = app;
