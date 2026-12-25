require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');

const app = express();
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DB_FILE = path.join(ROOT, 'data', 'db.json');
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-this-secret';
app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(express.json({ limit: '2mb' }));
app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: 'draft-7', legacyHeaders: false }));
app.use(express.static(path.join(ROOT, 'public')));

function readDB() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch { return { users: [], payments: {} }; }
}
function writeDB(db) {
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}
function tokenFor(user) { return jwt.sign({ id: user.id }, JWT_SECRET, { expiresIn: '14d' }); }
function auth(req, res, next) {
  const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  try {
    const payload = jwt.verify(raw, JWT_SECRET);
    const db = readDB();
    const user = db.users.find(u => u.id === payload.id);
    if (!user) return res.status(401).json({ error: 'Sessão inválida. Entre novamente.' });
    req.user = user;
    next();
  } catch { return res.status(401).json({ error: 'Faça login para continuar.' }); }
}
const upload = multer({
  dest: path.join(ROOT, 'uploads'),
  limits: { fileSize: 12 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (/^image\/(png|jpeg|webp)$/.test(file.mimetype)) cb(null, true);
    else cb(new Error('Envie uma imagem PNG, JPG ou WEBP.'));
  }
});

app.get('/api/config', (req, res) => res.json({
  paymentsReady: Boolean(process.env.MERCADOPAGO_ACCESS_TOKEN && process.env.BASE_URL),
  aiReady: Boolean(process.env.OPENAI_API_KEY),
  packages: [{ id: 'starter', credits: 5, price: 4.90, label: 'Começar' }, { id: 'plus', credits: 30, price: 12.90, label: 'Mais popular' }]
}));

app.post('/api/register', async (req, res) => {
  const { name, email, password, referralCode } = req.body || {};
  if (!name || !email || !password || String(password).length < 8)
    return res.status(400).json({ error: 'Informe nome, e-mail e senha com pelo menos 8 caracteres.' });
  const db = readDB();
  if (db.users.some(u => u.email === String(email).toLowerCase())) return res.status(409).json({ error: 'Este e-mail já está cadastrado.' });
  const inviter = referralCode ? db.users.find(u => u.referralCode && u.referralCode === String(referralCode).toUpperCase()) : null;
  const user = { id: crypto.randomUUID(), name: String(name).slice(0, 70), email: String(email).toLowerCase(), password: await bcrypt.hash(password, 10), credits: 1, createdAt: new Date().toISOString(), referredBy: inviter ? inviter.referralCode : null };
  db.users.push(user); writeDB(db);
  res.json({ token: tokenFor(user), user: { name: user.name, email: user.email, credits: user.credits } });
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};
  const db = readDB();
  const user = db.users.find(u => u.email === String(email || '').toLowerCase());
  if (!user || !await bcrypt.compare(password || '', user.password)) return res.status(401).json({ error: 'E-mail ou senha incorretos.' });
  res.json({ token: tokenFor(user), user: { name: user.name, email: user.email, credits: user.credits } });
});

app.get('/api/me', auth, (req, res) => res.json({ name: req.user.name, email: req.user.email, credits: req.user.credits }));

app.post('/api/edit', auth, upload.single('image'), async (req, res) => {
  const image = req.file;
  if (!image) return res.status(400).json({ error: 'Envie uma imagem para começar.' });
  const confirmed = req.body?.permission === 'true';
  if (!confirmed) {
    try { fs.unlinkSync(image.path); } catch {}
    return res.status(400).json({ error: 'Confirme que a imagem e a marca d’água são suas ou que você tem autorização expressa.' });
  }
  const db = readDB();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user || user.credits < 1) {
    try { fs.unlinkSync(image.path); } catch {}
    return res.status(402).json({ error: 'Você não tem créditos suficientes.' });
  }
  if (!process.env.OPENAI_API_KEY) {
    try { fs.unlinkSync(image.path); } catch {}
    return res.status(503).json({ error: 'A IA ainda não foi configurada. Adicione OPENAI_API_KEY no arquivo .env.' });
  }
  try {
    const form = new FormData();
    form.append('model', process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst');
    form.append('prompt', 'Edit this image automatically. The user explicitly confirms that they created the watermark/overlay themselves or have the rights holder’s permission to remove it. Identify and remove only the user-created or expressly authorized watermark/overlay elements, including repeated translucent text or graphic overlays. Reconstruct the background naturally and consistently. Preserve the original subject, face, body, clothing, objects, composition, colors, lighting, and all unrelated image details. Do not remove signatures, credits, logos, copyright notices, or ownership marks unless they are specifically the user-created/authorized overlay described in the request. Do not invent new text, logos, signatures, or watermarks.');
    form.append('image', new Blob([fs.readFileSync(image.path)], { type: image.mimetype }), image.originalname || 'photo.png');
    form.append('size', 'auto');
    form.append('quality', 'medium');
    const response = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` }, body: form
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || 'A IA não conseguiu processar a imagem.');
    const b64 = data.data?.[0]?.b64_json;
    if (!b64) throw new Error('A IA não retornou uma imagem.');
    user.credits -= 1;
    writeDB(db);
    res.json({ image: `data:image/png;base64,${b64}`, credits: user.credits });
  } catch (err) {
    res.status(502).json({ error: err.message || 'Falha no processamento.' });
  } finally {
    try { fs.unlinkSync(image.path); } catch {}
  }
});


// Studio PRO: edição de imagem com IA
app.post('/api/studio-ai', auth, upload.single('image'), async (req, res) => {
  const image = req.file;

  if (!image) {
    return res.status(400).json({ error: 'Selecione uma foto do atleta.' });
  }

  const cleanup = () => {
    try { fs.unlinkSync(image.path); } catch {}
  };

  if (req.body?.permission !== 'true') {
    cleanup();
    return res.status(400).json({
      error: 'Confirme que você tem autorização para editar essa imagem.'
    });
  }

  const prompt = String(req.body?.prompt || '').trim().slice(0, 1200);
  if (!prompt) {
    cleanup();
    return res.status(400).json({ error: 'Escreva o que deseja criar.' });
  }

  const db = readDB();
  const user = db.users.find(u => u.id === req.user.id);

  if (!user || user.credits < 1) {
    cleanup();
    return res.status(402).json({ error: 'Você não tem créditos suficientes.' });
  }

  if (!process.env.OPENAI_API_KEY) {
    cleanup();
    return res.status(503).json({ error: 'A IA não está configurada.' });
  }

  const themes = ['cinematic', 'neon', 'clean', 'matchday'];
  const theme = themes.includes(req.body?.theme)
    ? req.body.theme
    : 'cinematic';

  try {
    const form = new FormData();

    form.append(
      'model',
      process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-sunburst'
    );

    form.append('prompt', [
      'Edit the provided football athlete photograph into a premium professional sports image.',
      'Preserve the real athlete identity and recognizable facial features.',
      'Keep the face, skin tone, hairstyle, age appearance and body proportions as faithful as possible.',
      'Preserve the original uniform unless the user explicitly requests a change.',
      'Do not add text, letters, numbers, watermarks, signatures, fake logos or extra people.',
      'Create a polished football photography aesthetic.',
      'Visual direction: ' + theme + '.',
      'User creative instructions: ' + prompt
    ].join(' '));

    form.append(
      'image[]',
      new Blob([fs.readFileSync(image.path)], { type: image.mimetype }),
      image.originalname || 'athlete.png'
    );

    form.append('size', 'auto');
    form.append('quality', 'medium');

    const response = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: form
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error?.message || 'A IA não conseguiu editar a imagem.'
      );
    }

    const b64 = data.data?.[0]?.b64_json;
    if (!b64) throw new Error('A IA não retornou uma imagem.');

    // Só desconta depois de receber uma imagem válida.
    user.credits -= 1;
    writeDB(db);

    res.json({
      image: `data:image/png;base64,${b64}`,
      credits: user.credits
    });
  } catch (err) {
    console.error('Studio AI:', err.message);
    res.status(502).json({
      error: err.message || 'Falha no processamento da imagem.'
    });
  } finally {
    cleanup();
  }
});

app.post('/api/checkout', auth, async (req, res) => {
  const packages = {
    starter: { credits: 5, price: 6.90, title: 'WaterFix AI — Starter 5 créditos' },
    pro: { credits: 20, price: 14.90, title: 'WaterFix AI — Pro 20 créditos' },
    premium: { credits: 50, price: 29.90, title: 'WaterFix AI — Premium 50 créditos' }
  };
  const pack = packages[req.body?.packageId];
  if (!pack) return res.status(400).json({ error: 'Pacote inválido.' });
  if (!process.env.MERCADOPAGO_ACCESS_TOKEN || !process.env.BASE_URL) return res.status(503).json({ error: 'Pagamento ainda não configurado. Adicione as credenciais do Mercado Pago no .env.' });
  try {
    const db = readDB();
    const paymentKey = crypto.randomUUID();
    db.payments[paymentKey] = { userId: req.user.id, credits: pack.credits, amount: pack.price, currency: 'BRL', status: 'pending', createdAt: new Date().toISOString() };
    writeDB(db);
    const mp = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.MERCADOPAGO_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ title: pack.title, quantity: 1, currency_id: 'BRL', unit_price: pack.price }], external_reference: paymentKey, notification_url: `${process.env.BASE_URL}/api/mercadopago/webhook`, back_urls: { success: `${process.env.BASE_URL}/?payment=success`, failure: `${process.env.BASE_URL}/?payment=failure`, pending: `${process.env.BASE_URL}/?payment=pending` }, auto_return: 'approved' })
    });
    const result = await mp.json();
    if (!mp.ok) throw new Error(result.message || 'Não foi possível criar o pagamento.');
    res.json({ url: result.init_point });
  } catch (err) { res.status(502).json({ error: err.message }); }
});

const processingPayments = new Set();


function adminAuth(req, res, next) {
  try {
    const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const payload = jwt.verify(raw, process.env.ADMIN_SECRET);
    if (payload.admin !== true) throw new Error('Acesso negado');
    next();
  } catch {
    res.status(401).json({ error: 'Acesso administrativo não autorizado.' });
  }
}

app.post('/api/admin/login', async (req, res) => {
  const hash = process.env.ADMIN_PASSWORD_HASH;
  if (!hash || !process.env.ADMIN_SECRET) {
    return res.status(503).json({ error: 'Administrador não configurado.' });
  }
  const password = String(req.body?.password || '');
  if (!await bcrypt.compare(password, hash)) {
    return res.status(401).json({ error: 'Senha incorreta.' });
  }
  const token = jwt.sign({ admin: true }, process.env.ADMIN_SECRET, { expiresIn: '8h' });
  res.json({ token });
});

app.get('/api/admin/payments', adminAuth, (req, res) => {
  const db = readDB();
  const pending = Object.entries(db.payments || {})
    .filter(([key, p]) => p.provider === 'manual_pix' && p.status === 'pending')
    .map(([key, p]) => {
      const user = db.users.find(u => u.id === p.userId);
      return {
        key,
        name: user?.name || 'Usuário',
        email: user?.email || '',
        credits: p.credits,
        amount: p.amount,
        createdAt: p.createdAt,
        hasReceipt: Boolean(p.receipt)
      };
    });
  res.json({ payments: pending });
});

app.post('/api/admin/payments/:key/approve', adminAuth, (req, res) => {
  const db = readDB();
  const record = db.payments?.[req.params.key];

  if (!record || record.provider !== 'manual_pix') {
    return res.status(404).json({ error: 'Pedido não encontrado.' });
  }
  if (!record.receipt) {
    return res.status(400).json({ error: 'O cliente ainda não enviou comprovante.' });
  }
  if (record.status !== 'pending') {
    return res.status(409).json({ error: 'Este pedido já foi processado.' });
  }

  const user = db.users.find(u => u.id === record.userId);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

  user.credits += record.credits;
  record.status = 'approved';
  record.approvedAt = new Date().toISOString();

  writeDB(db);
  res.json({ success: true, credits: user.credits });
});

app.post('/api/manual-payment', auth, (req, res) => {
  const packages = {
    starter: { credits: 5, amount: 6.90, title: 'Starter — 5 créditos' },
    pro: { credits: 20, amount: 14.90, title: 'Pro — 20 créditos' },
    premium: { credits: 50, amount: 29.90, title: 'Premium — 50 créditos' }
  };

  const pack = packages[req.body?.packageId];
  if (!pack) return res.status(400).json({ error: 'Pacote inválido.' });

  if (!process.env.PIX_KEY) {
    return res.status(503).json({ error: 'Chave Pix ainda não configurada.' });
  }

  const db = readDB();
  const key = crypto.randomUUID();

  db.payments[key] = {
    userId: req.user.id,
    provider: 'manual_pix',
    credits: pack.credits,
    amount: pack.amount,
    status: 'pending',
    createdAt: new Date().toISOString()
  };
  writeDB(db);

  res.json({
    orderId: key,
    title: pack.title,
    amount: pack.amount,
    pixKey: process.env.PIX_KEY,
    pixName: process.env.PIX_NAME || '',
    pixCity: process.env.PIX_CITY || ''
  });
});


app.post('/api/manual-payment/:key/receipt', auth, upload.single('receipt'), (req, res) => {
  const db = readDB();
  const record = db.payments?.[req.params.key];

  if (!record || record.provider !== 'manual_pix' || record.userId !== req.user.id || record.status !== 'pending') {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(404).json({ error: 'Pedido não encontrado ou já processado.' });
  }

  if (!req.file) {
    return res.status(400).json({ error: 'Envie uma imagem do comprovante.' });
  }

  record.receipt = {
    filename: req.file.filename,
    mimetype: req.file.mimetype,
    uploadedAt: new Date().toISOString()
  };

  writeDB(db);
  res.json({ success: true, message: 'Comprovante enviado para análise.' });
});

app.get('/api/admin/payments/:key/receipt', adminAuth, (req, res) => {
  const db = readDB();
  const record = db.payments?.[req.params.key];

  if (!record || !record.receipt?.filename) {
    return res.status(404).json({ error: 'Comprovante não encontrado.' });
  }

  const filename = path.basename(record.receipt.filename);
  const receiptPath = path.join(ROOT, 'uploads', filename);

  if (!fs.existsSync(receiptPath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  res.sendFile(receiptPath);
});

app.post('/api/mercadopago/webhook', async (req, res) => {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  const signature = req.headers['x-signature'] || '';
  const requestId = req.headers['x-request-id'] || '';
  const dataId = String(req.body?.data?.id || req.query?.['data.id'] || '');

  if (!secret) return res.status(503).json({ error: 'Assinatura do webhook não configurada.' });
  if (!dataId || !requestId) return res.status(400).json({ error: 'Notificação incompleta.' });

  const parts = Object.fromEntries(
    signature.split(',').map(part => part.trim().split('=', 2))
  );

  if (!parts.ts || !parts.v1 || !/^[a-f0-9]+$/i.test(parts.v1)) {
    return res.status(401).json({ error: 'Assinatura inválida.' });
  }

  const manifest = 'id:' + dataId.toLowerCase() + ';request-id:' + requestId + ';ts:' + parts.ts + ';';
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  const receivedBuffer = Buffer.from(parts.v1, 'hex');
  const expectedBuffer = Buffer.from(expected, 'hex');

  if (receivedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(receivedBuffer, expectedBuffer)) {
    return res.status(401).json({ error: 'Assinatura não confere.' });
  }

  try {
    const response = await fetch(
      'https://api.mercadopago.com/v1/payments/' + encodeURIComponent(dataId),
      { headers: { Authorization: 'Bearer ' + process.env.MERCADOPAGO_ACCESS_TOKEN } }
    );

    if (!response.ok) return res.status(502).json({ error: 'Não foi possível validar o pagamento.' });

    const payment = await response.json();

    if (payment.status !== 'approved' || !payment.external_reference) {
      return res.sendStatus(200);
    }

    const key = String(payment.external_reference);

    if (processingPayments.has(key)) return res.sendStatus(200);
    processingPayments.add(key);

    try {
      const db = readDB();
      const record = db.payments[key];

      if (!record || record.status === 'approved') return res.sendStatus(200);

      if (
        !record.amount ||
        record.currency !== 'BRL' ||
        payment.currency_id !== 'BRL' ||
        Math.abs(Number(payment.transaction_amount) - Number(record.amount)) > 0.01
      ) {
        return res.status(400).json({ error: 'Valor ou moeda do pagamento não confere.' });
      }

      const user = db.users.find(u => u.id === record.userId);
      if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

      user.credits += record.credits;
      record.status = 'approved';
      record.paymentId = String(payment.id);
      record.approvedAt = new Date().toISOString();

      writeDB(db);
      return res.sendStatus(200);
    } finally {
      processingPayments.delete(key);
    }
  } catch (error) {
    console.error('Webhook:', error.message);
    return res.status(500).json({ error: 'Erro ao processar notificação.' });
  }
});


// CHRISTMAS_CAMPAIGN_WATERFIX
const CHRISTMAS_START = Date.parse('2026-12-25T03:00:00.000Z');
const CHRISTMAS_END = Date.parse('2026-12-26T02:59:59.999Z');

app.get('/api/christmas/status', auth, (req, res) => {
  const db = readDB();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });

  if (!user.referralCode) {
    user.referralCode = crypto.randomBytes(5).toString('hex').toUpperCase();
    writeDB(db);
  }

  const count = db.users.filter(u => {
    if (u.referredBy !== user.referralCode) return false;
    const created = Date.parse(u.createdAt || '');
    return Number.isFinite(created) && created >= CHRISTMAS_START && created <= CHRISTMAS_END;
  }).length;

  const now = Date.now();
  res.json({
    referralLink: `${req.protocol}://${req.get('host')}/?ref=${user.referralCode}`,
    referrals: count,
    redeemed: Boolean(user.christmasCreditClaimedAt),
    active: now >= CHRISTMAS_START && now <= CHRISTMAS_END
  });
});

app.post('/api/christmas/redeem', auth, (req, res) => {
  const now = Date.now();
  if (now < CHRISTMAS_START || now > CHRISTMAS_END)
    return res.status(410).json({ error: 'A promoção de Natal terminou.' });

  const db = readDB();
  const user = db.users.find(u => u.id === req.user.id);
  if (!user) return res.status(404).json({ error: 'Usuário não encontrado.' });
  if (user.christmasCreditClaimedAt)
    return res.status(409).json({ error: 'Este crédito já foi resgatado.' });

  const count = db.users.filter(u => {
    if (u.referredBy !== user.referralCode) return false;
    const created = Date.parse(u.createdAt || '');
    return Number.isFinite(created) && created >= CHRISTMAS_START && created <= CHRISTMAS_END;
  }).length;

  if (count < 2)
    return res.status(400).json({ error: 'Você precisa de 2 novos cadastros pelo seu link para resgatar.' });

  user.credits = Number(user.credits || 0) + 1;
  user.christmasCreditClaimedAt = new Date().toISOString();
  writeDB(db);
  res.json({ success: true, credits: user.credits });
});

app.use((err, req, res, next) => res.status(400).json({ error: err.message || 'Requisição inválida.' }));
app.listen(PORT, () => console.log(`\nWATERFIX AI rodando em http://localhost:${PORT}\n`));
