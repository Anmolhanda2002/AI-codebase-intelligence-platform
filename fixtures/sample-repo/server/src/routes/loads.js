const express = require('express');
const { requireAuth } = require('../middleware/auth');
const controller = require('../controllers/loadController');

const router = express.Router();

router.get('/', requireAuth, controller.listLoads);
router.post('/', requireAuth, controller.createLoad);
router.post('/search', controller.searchLoads);
router.patch('/:id/status', requireAuth, controller.updateLoadStatus);
router.delete('/:id', controller.deleteLoad);

module.exports = router;
