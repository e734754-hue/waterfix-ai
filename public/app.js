const $ = (s) => document.querySelector(s);
const state = { token: localStorage.getItem('waterfix_token') || '', user: null, image: null, file: null, mode: 'login' };

function headers(json=true) { const h = {}; if (state.token) h.Authorization = `Bearer ${state.token}`; if (json) h['Content-Type'] = 'application/json'; return h; }
async function api(url, options={}) {
  const response = await fetch(url, { ...options, headers: { ...(options.body instanceof FormData ? {} : headers()), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Não foi possível concluir.');
  return data;
}
function showMessage(el, text, success=false) { el.textContent = text; el.classList.toggle('success', success); }
function updateUser(user) {
  state.user = user;
  const logged = Boolean(user);
  $('#loginOpen').classList.toggle('hidden', logged);
  $('#signupOpen').classList.toggle('hidden', logged);
  $('#logoutBtn').classList.toggle('hidden', !logged);
  $('#creditPill').classList.toggle('hidden', !logged);
  if (logged) $('#creditCount').textContent = user.credits;
  if (typeof loadChristmasCampaign === 'function') loadChristmasCampaign();
  $('#processBtn').disabled = !(logged && state.image && $('#permissionCheck').checked);
}
async function refreshUser() {
  if (!state.token) return updateUser(null);
  try { updateUser(await api('/api/me', { headers: headers(false) })); }
  catch { state.token = ''; localStorage.removeItem('waterfix_token'); updateUser(null); }
}
function openAuth(mode) {
  state.mode = mode;
  const signup = mode === 'signup';
  $('#authEyebrow').textContent = signup ? 'CRIE SEU ESPAÇO' : 'BEM-VINDO DE VOLTA';
  $('#authTitle').textContent = signup ? 'Crie sua conta' : 'Entre na sua conta';
  $('#authDesc').textContent = signup ? 'Ganhe 1 crédito para sua primeira edição.' : 'Acesse seus créditos e continue editando.';
  $('#nameField').classList.toggle('hidden', !signup);
  $('#authSubmit').textContent = signup ? 'Criar conta ↗' : 'Entrar ↗';
  $('#switchText').textContent = signup ? 'Já tem uma conta?' : 'Ainda não tem conta?';
  $('#switchAuth').textContent = signup ? 'Entrar' : 'Criar conta';
  $('#authMessage').textContent = '';
  $('#authModal').classList.remove('hidden');
}
$('#loginOpen').addEventListener('click', () => openAuth('login'));
$('#signupOpen').addEventListener('click', () => openAuth('signup'));
$('#switchAuth').addEventListener('click', () => openAuth(state.mode === 'login' ? 'signup' : 'login'));
document.querySelectorAll('[data-close="1"]').forEach(el => el.addEventListener('click', () => $('#authModal').classList.add('hidden')));
$('#logoutBtn').addEventListener('click', () => { state.token = ''; localStorage.removeItem('waterfix_token'); updateUser(null); });
$('#authForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const payload = Object.fromEntries(form.entries());
  const endpoint = state.mode === 'signup' ? '/api/register' : '/api/login';
  if (state.mode === 'signup') payload.referralCode = new URLSearchParams(location.search).get('ref') || '';
  $('#authSubmit').disabled = true;
  showMessage($('#authMessage'), 'Só um instante...');
  try {
    const result = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
    state.token = result.token; localStorage.setItem('waterfix_token', state.token); updateUser(result.user);
    $('#authModal').classList.add('hidden'); event.currentTarget.reset();
  } catch (err) { showMessage($('#authMessage'), err.message); }
  finally { $('#authSubmit').disabled = false; }
});

function setImage(file) {
  if (!file) return;

  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    return showMessage($('#editorMessage'), 'Use uma imagem PNG, JPG ou WEBP.');
  }

  if (file.size > 12 * 1024 * 1024) {
    return showMessage($('#editorMessage'), 'A imagem precisa ter até 12 MB.');
  }

  showMessage($('#editorMessage'), 'Carregando imagem...');

  const reader = new FileReader();

  reader.onerror = () => {
    showMessage($('#editorMessage'), 'Não foi possível ler o arquivo.');
  };

  reader.onload = () => {
    const img = new Image();

    img.onload = () => {
      if (!img.naturalWidth || !img.naturalHeight) {
        return showMessage($('#editorMessage'), 'Imagem inválida. Tente outra cópia em JPG ou PNG.');
      }

      state.image = img;
      state.file = file;
      state.previewUrl = reader.result;

      $('#originalPreview').src = reader.result;
      $('#fileName').textContent = file.name;
      $('#imageDimensions').textContent =
        img.naturalWidth + ' × ' + img.naturalHeight + ' px';

      $('#dropzone').classList.add('hidden');
      $('#workspace').classList.remove('hidden');
      $('#resultBox').classList.add('hidden');
      $('#editorMessage').textContent = '';

      updateUser(state.user);
    };

    img.onerror = () => {
      showMessage($('#editorMessage'), 'Não foi possível decodificar essa imagem. Tente outra cópia JPG ou PNG.');
    };

    img.src = reader.result;
  };

  reader.readAsDataURL(file);
}
$('#chooseFile').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', e => setImage(e.target.files[0]));
$('#changeImage').addEventListener('click', () => $('#fileInput').click());
const drop = $('#dropzone');
drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
drop.addEventListener('drop', e => { e.preventDefault(); drop.classList.remove('drag'); setImage(e.dataTransfer.files[0]); });
$('#permissionCheck').addEventListener('change', () => updateUser(state.user));

$('#processBtn').addEventListener('click', async () => {
  if (!state.user) return openAuth('login');
  if (!state.file) return showMessage($('#editorMessage'), 'Envie uma imagem primeiro.');
  if (!$('#permissionCheck').checked) return showMessage($('#editorMessage'), 'Confirme que tem autorização para remover a marca d’água.');
  if (state.user.credits < 1) { showMessage($('#editorMessage'), 'Seus créditos acabaram. Escolha um pacote abaixo.'); document.querySelector('#precos').scrollIntoView({ behavior: 'smooth' }); return; }
  $('#processBtn').disabled = true; $('#processBtn').innerHTML = 'Analisando e editando automaticamente… <span class="spinner">◌</span>';
  showMessage($('#editorMessage'), 'A IA está analisando a imagem inteira e procurando somente as marcas d’água que você tem autorização para remover.');
  try {
    const form = new FormData();
    form.append('image', state.file, state.file.name);
    form.append('permission', 'true');
    const result = await api('/api/edit', { method: 'POST', body: form, headers: { Authorization: `Bearer ${state.token}` } });
    $('#resultImage').src = result.image; $('#downloadBtn').href = result.image; $('#resultBox').classList.remove('hidden');
    updateUser({ ...state.user, credits: result.credits });
    showMessage($('#editorMessage'), 'Edição automática concluída. Confira o resultado abaixo.', true);
  } catch (err) { showMessage($('#editorMessage'), err.message); }
  finally { $('#processBtn').innerHTML = 'Remover marca d’água automaticamente <span>✦</span>'; updateUser(state.user); }
});

document.querySelectorAll('.buy-btn').forEach(btn => btn.addEventListener('click', async () => {
  if (!state.user) return openAuth('login');
  btn.disabled = true; const old = btn.textContent; btn.textContent = 'Abrindo pagamento…';
  try { const result = await api('/api/checkout', { method: 'POST', body: JSON.stringify({ packageId: btn.dataset.package }), headers: headers() }); window.location.href = result.url; }
  catch (err) { alert(err.message); btn.disabled = false; btn.textContent = old; }
}));

(async function init() {
  await refreshUser();
  try {
    const config = await api('/api/config');
    if (!config.aiReady) showMessage($('#editorMessage'), 'Demonstração pronta: configure OPENAI_API_KEY no .env para ativar a edição com IA.');
    if (!config.paymentsReady) $('#precos .payment-foot').textContent = 'Modo de configuração: adicione as credenciais do Mercado Pago no .env para ativar pagamentos reais.';
  } catch {}
  const params = new URLSearchParams(location.search);
  if (params.has('payment')) { showMessage($('#editorMessage'), params.get('payment') === 'success' ? 'Pagamento recebido. Os créditos serão liberados após a confirmação do Mercado Pago.' : 'O pagamento não foi concluído.'); history.replaceState({}, '', '/#editor'); }
})();


// CHRISTMAS_CAMPAIGN_WATERFIX
async function loadChristmasCampaign() {
  const logged = Boolean(state.token && state.user);
  $('#christmasLoggedOut').classList.toggle('hidden', logged);
  $('#christmasLoggedIn').classList.toggle('hidden', !logged);
  if (!logged) return;

  try {
    const data = await api('/api/christmas/status', { headers: headers(false) });
    $('#christmasLink').value = data.referralLink;
    $('#christmasProgress').textContent = `${data.referrals} de 2 convites concluídos`;
    $('#christmasProgressBar').style.width = `${Math.min(data.referrals, 2) * 50}%`;

    const button = $('#christmasRedeem');
    button.disabled = !data.active || data.referrals < 2 || data.redeemed;
    button.textContent = data.redeemed ? 'Crédito já resgatado ✓' :
      data.referrals >= 2 ? 'Resgatar meu crédito' : 'Convide mais 2 amigos';

    if (!data.active) $('#christmasMessage').textContent = 'A promoção de Natal foi encerrada.';
    else if (data.redeemed) $('#christmasMessage').textContent = 'Seu crédito extra já foi adicionado à conta!';
    else $('#christmasMessage').textContent = 'Compartilhe seu link com dois amigos para liberar o presente.';
  } catch (error) {
    $('#christmasMessage').textContent = error.message;
  }
}

$('#christmasSignup').addEventListener('click', () => openAuth('signup'));

$('#christmasCopy').addEventListener('click', async () => {
  const link = $('#christmasLink').value;
  try {
    await navigator.clipboard.writeText(link);
    $('#christmasMessage').textContent = 'Link copiado! Envie para seus amigos.';
  } catch {
    $('#christmasLink').select();
    $('#christmasMessage').textContent = 'Selecione e copie o link.';
  }
});

$('#christmasRedeem').addEventListener('click', async () => {
  const button = $('#christmasRedeem');
  button.disabled = true;
  try {
    const result = await api('/api/christmas/redeem', {
      method: 'POST',
      body: JSON.stringify({})
    });
    if (state.user) state.user.credits = result.credits;
    $('#creditCount').textContent = result.credits;
    $('#christmasMessage').textContent = 'Presente resgatado! Seu crédito foi adicionado. 🎁';
    await loadChristmasCampaign();
  } catch (error) {
    $('#christmasMessage').textContent = error.message;
    await loadChristmasCampaign();
  }
});

if (new URLSearchParams(location.search).has('ref')) openAuth('signup');
