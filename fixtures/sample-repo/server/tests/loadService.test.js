const { createLoad } = require('../src/services/loadService');

describe('createLoad', () => {
  it('rejects non-positive weight', async () => {
    await expect(createLoad({ weightKg: 0 }, 'u1')).rejects.toThrow('weightKg must be positive');
  });
});
