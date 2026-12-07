const express = require('express');

function createHistoryRouter({ requireAdminPassword, store }) {
  const router = express.Router();

  router.get('/', requireAdminPassword, (req, res) => {
    const requested = Number(req.query.limit);
    const limit = Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, 500) : 100;
    const { date, category } = req.query;
    const rows = store.readHistory({ limit, date, category });
    res.json(rows);
  });

  router.delete('/', requireAdminPassword, (req, res) => {
    store.clearHistory();
    res.json({ message: '操作记录已清空' });
  });

  return router;
}

module.exports = { createHistoryRouter };
