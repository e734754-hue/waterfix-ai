const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const DB = path.join(__dirname, '../data/payments.json');
const UPLOADS = path.join(__dirname, '../uploads/comprovantes');

fs.mkdirSync(path.dirname(DB), { recursive: true });
fs.mkdirSync(UPLOADS, { recursive: true });

if (!fs.existsSync(DB)) {
  fs.writeFileSync(DB, JSON.stringify({ payments: [] }, null, 2));
}

const packages = {
  starter: { name: 'Starter', credits: 5, price: 4.90 },
  plus: { name: 'Plus', credits: 30, price: 12.90 }
};

function readDB() {
  return JSON.parse(fs.readFileSync(DB, 'utf8'));
}

function saveDB(data) {
  fs.writeFileSync(DB, JSON.stringify(data, null, 2));
}

const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, UPLOADS),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    cb(null, allowed.includes(file.mimetype));
  }
});

function paymentRoutes(app, auth, adminAuth, dbFile) {
  const usersDB = dbFile || path.join(__dirname, '../data/db.json');

  app.get('/api/manual-payment/packages', auth, (_, res) => {
    res.json(packages);
  });

  app.post('/api/manual-payment', auth, (req, res) => {
    const { packageId } = req.body;
    const pack = packages[packageId];

    if (!pack) {
      return res.status(400).json({ error: 'Pacote inválido.' });
    }

    const payment = {
      id: crypto.randomUUID(),
      userId: req.user.id,
      packageId,
      credits: pack.credits,
      amount: pack.price,
      status: 'pending',
      receipt: null,
      createdAt: new Date().toISOString()
    };

    const data = readDB();
    data.payments.push(payment);
    saveDB(data);

    res.json({
      payment,
      pixKey: process.env.PIX_KEY || '',
      pixName: process.env.PIX_NAME || '',
      pixCity: process.env.PIX_CITY || ''
    });
  });

  app.post('/api/manual-payment/:id/receipt',
    auth,
    upload.single('receipt'),
    (req, res) => {
      const data = readDB();
      const payment = data.payments.find(
        p => p.id === req.params.id && p.userId === req.user.id
      );

      if (!payment || payment.status !== 'pending') {
        if (req.file) fs.unlinkSync(req.file.path);
        return res.status(404).json({ error: 'Pagamento não encontrado.' });
      }

      if (!req.file) {
        return res.status(400).json({ error: 'Envie uma imagem válida.' });
      }

      payment.receipt = req.file.filename;
      payment.receiptSentAt = new Date().toISOString();
      saveDB(data);

      res.json({ success: true, message: 'Comprovante enviado.' });
    }
  );

  app.get('/api/admin/manual-payments', adminAuth, (_, res) => {
    const data = readDB();
    res.json(data.payments);
  });

  app.get('/api/admin/manual-payments/:id/receipt', adminAuth, (req, res) => {
    const data = readDB();
    const payment = data.payments.find(p => p.id === req.params.id);

    if (!payment || !payment.receipt) {
      return res.status(404).json({ error: 'Comprovante não encontrado.' });
    }

    res.sendFile(path.join(UPLOADS, path.basename(payment.receipt)));
  });

  app.post('/api/admin/manual-payments/:id/approve', adminAuth, (req, res) => {
    const data = readDB();
    const payment = data.payments.find(p => p.id === req.params.id);

    if (!payment || payment.status !== 'pending' || !payment.receipt) {
      return res.status(400).json({
        error: 'Pagamento inválido ou sem comprovante.'
      });
    }

    const users = JSON.parse(fs.readFileSync(usersDB, 'utf8'));
    const user = users.users.find(u => u.id === payment.userId);

    if (!user) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    // A aprovação deve ocorrer somente após confirmar o Pix recebido.
    user.credits = Number(user.credits || 0) + payment.credits;
    payment.status = 'approved';
    payment.approvedAt = new Date().toISOString();

    fs.writeFileSync(usersDB, JSON.stringify(users, null, 2));
    saveDB(data);

    res.json({ success: true, creditsAdded: payment.credits });
  });

  app.post('/api/admin/manual-payments/:id/reject', adminAuth, (req, res) => {
    const data = readDB();
    const payment = data.payments.find(p => p.id === req.params.id);

    if (!payment || payment.status !== 'pending') {
      return res.status(404).json({ error: 'Pagamento não encontrado.' });
    }

    payment.status = 'rejected';
    payment.rejectedAt = new Date().toISOString();
    saveDB(data);

    res.json({ success: true });
  });
}

module.exports = { paymentRoutes };
