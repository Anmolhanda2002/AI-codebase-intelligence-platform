const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const crypto = require('crypto');

function readReport(req, res) {
  const data = fs.readFileSync(path.join(__dirname, '../reports', req.query.name));
  res.send(data);
}

function compressReport(name) {
  exec('gzip ' + name);
}

function hashPassword(pw) {
  return crypto.createHash('md5').update(pw).digest('hex');
}

module.exports = { readReport, compressReport, hashPassword };
