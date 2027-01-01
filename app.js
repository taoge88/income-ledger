'use strict';
/* 收益记账 网页版：纯静态 + Supabase（Auth + Postgres + RLS） */

// ---------- 纯函数（统计口径与小程序版一致，可在 node 里单测） ----------
const pad = n => String(n).padStart(2, '0');
const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => fmtDate(new Date());
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return fmtDate(d); };
const shiftMonth = (month, n) => { const [y, m] = month.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const round2 = n => Math.round(Number(n || 0) * 100) / 100;
const fmtMoney = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = n => '¥' + fmtMoney(n);
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const COLORS = ['#ec4899', '#eab308', '#14b8a6', '#8b5cf6', '#f97316', '#3b82f6', '#22c55e', '#ef4444', '#06b6d4', '#a855f7',
  '#84cc16', '#f43f5e', '#0ea5e9', '#d946ef', '#65a30d'];
const PRESETS = ['没玩', '在赶路', '休息', '加班'];
const DEFAULT_ACCOUNTS = ['号1', '号2', '号3', '号4', '号5', '号6', '号7', '号8', '号9', '号10'];

// day: {date, note, amounts:[number,...]}  amounts 下标与账号顺序一致
function dayTotal(d) { return round2((d.amounts || []).reduce((s, v) => s + Number(v || 0), 0)); }
function summarize(days, accountCount) {
  let total = 0, activeDays = 0, bestDay = null;
  const byAccount = new Array(accountCount).fill(0);
  const accountDays = new Array(accountCount).fill(0);
  days.forEach(d => {
    const t = dayTotal(d); total += t;
    if (t > 0) { activeDays++; if (!bestDay || t > bestDay.total) bestDay = { date: d.date, total: t }; }
    (d.amounts || []).forEach((v, i) => {
      if (i >= accountCount) return;
      byAccount[i] = round2(byAccount[i] + Number(v || 0));
      if (Number(v) > 0) accountDays[i]++;
    });
  });
  total = round2(total);
  return { total, activeDays, bestDay, byAccount, accountDays, avg: activeDays ? round2(total / activeDays) : 0 };
}
// 近7天均值：所选日期前7天内，该账号已记金额（>0）的平均；无记录返回 null
function avg7(daysByDate, date, idx) {
  let sum = 0, n = 0;
  for (let i = 1; i <= 7; i++) {
    const d = daysByDate[addDays(date, -i)];
    const v = d ? Number((d.amounts || [])[idx] || 0) : 0;
    if (v > 0) { sum += v; n++; }
  }
  return n ? round2(sum / n) : null;
}
// 漏填：昨天往前7天，没有任何进账（合计=0）的天；有备注也算漏填并标记
function gapDays(daysByDate, today) {
  const gaps = [];
  for (let i = 7; i >= 1; i--) {
    const date = addDays(today, -i);
    const d = daysByDate[date];
    if (!d || dayTotal(d) <= 0) gaps.push({ date, label: `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`, hasNote: !!(d && d.note) });
  }
  return gaps;
}
// 解析导入 CSV（宽表 日期,合计,备注,号1.. / 长表 日期,账号,金额,备注）或 JSON
// 返回 [{date, note, amountsByName:{账号名:金额}}]
function parseImport(text) {
  text = String(text || '').trim();
  if (!text) throw new Error('内容为空');
  if (text[0] === '[' || text[0] === '{') {
    const obj = JSON.parse(text);
    const arr = Array.isArray(obj) ? obj : (obj.days || []);
    return arr.filter(d => d && /^\d{4}-\d{2}-\d{2}$/.test(d.date)).map(d => ({
      date: d.date, note: d.note || '',
      amountsByName: d.amounts && !Array.isArray(d.amounts) ? d.amounts
        : Object.fromEntries((d.items || []).map(i => [i.accountName || i.name, i.amount]))
    }));
  }
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  const split = l => l.split(',').map(s => s.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]);
  const days = {};
  const ensure = date => days[date] || (days[date] = { date, note: '', amountsByName: {} });
  if (head.includes('账号') && head.includes('金额')) {
    const di = head.indexOf('日期'), ai = head.indexOf('账号'), mi = head.indexOf('金额'), ni = head.indexOf('备注');
    lines.slice(1).forEach(l => {
      const c = split(l); if (!/^\d{4}-\d{2}-\d{2}$/.test(c[di] || '')) return;
      const d = ensure(c[di]); const v = Number(c[mi]); if (v) d.amountsByName[c[ai]] = v;
      if (ni >= 0 && c[ni]) d.note = c[ni];
    });
  } else {
    const di = Math.max(0, head.indexOf('日期')), ni = head.indexOf('备注');
    const accCols = head.map((h, i) => ({ h, i })).filter(x => x.i !== di && x.i !== ni && x.h !== '合计' && x.h);
    lines.slice(1).forEach(l => {
      const c = split(l); if (!/^\d{4}-\d{2}-\d{2}$/.test(c[di] || '')) return;
      const d = ensure(c[di]); if (ni >= 0) d.note = c[ni] || '';
      accCols.forEach(({ h, i }) => { const v = Number(c[i]); if (v) d.amountsByName[h] = v; });
    });
  }
  return Object.values(days).sort((a, b) => a.date < b.date ? -1 : 1);
}
// 把导入结果转成可入库的记录；未知账号名自动追加到账号列表
function importToRecords(parsed, accountNames) {
  const names = accountNames.slice();
  parsed.forEach(d => Object.keys(d.amountsByName).forEach(n => { if (!names.includes(n)) names.push(n); }));
  const records = parsed
    .map(d => {
      const amounts = names.map(n => round2(Number(d.amountsByName[n] || 0)));
      return { date: d.date, note: d.note || '', amounts, total: dayTotal({ amounts }) };
    })
    .filter(r => r.total > 0 || r.note);
  return { records, accountNames: names };
}
function toWideCsv(days, accountNames) {
  const head = ['日期', '合计', '备注', ...accountNames].join(',');
  const esc = s => /[",\n]/.test(String(s)) ? '"' + String(s).replace(/"/g, '""') + '"' : String(s);
  const rows = days.slice().sort((a, b) => a.date < b.date ? -1 : 1).map(d =>
    [d.date, dayTotal(d).toFixed(2), esc(d.note || ''),
     ...accountNames.map((_, i) => { const v = Number((d.amounts || [])[i] || 0); return v ? v.toFixed(2) : ''; })].join(','));
  return '\uFEFF' + [head, ...rows].join('\n');
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { pad, fmtDate, addDays, shiftMonth, round2, dayTotal, summarize, avg7, gapDays, parseImport, importToRecords, toWideCsv };
}

// ---------- 浏览器部分 ----------
if (typeof document !== 'undefined') {
const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cfg = window.LEDGER_CONFIG || {};
const configOk = cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY
  && !cfg.SUPABASE_URL.includes('你的项目') && !cfg.SUPABASE_ANON_KEY.includes('粘贴');
const sb = configOk && window.supabase ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

const state = {
  user: null, profile: null, profiles: [],
  ledgerName: '李老师专属', accountNames: DEFAULT_ACCOUNTS.slice(),
  days: [], byDate: {}, tab: 'entry',
  entryDate: todayStr(), dashMonth: todayStr().slice(0, 7),
  overviewYear: Number(todayStr().slice(0, 4)), yearYear: Number(todayStr().slice(0, 4)),
  expandedMonths: new Set(), gapDismissed: false, gapOpen: false, selectedCalDay: '',
  entryValues: [], entryNote: '', saveStatus: ''
};
let toastTimer = null;
function toast(msg) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}
function setTitle() {
  $('#ledger-title').textContent = state.user ? state.ledgerName : '收益记账';
  $('#topbar-sub').textContent = state.user ? state.user.email.replace(/^(.{2}).*(@.*)$/, '$1***$2') : '';
}

// ---------- 数据层 ----------
// 查自己的审核资料；没有就建一条待审核申请（管理员的资料由 supabase-approval.sql 预置）
async function ensureProfile() {
  const { data, error } = await sb.from('profiles')
    .select('user_id,email,approved,is_admin,created_at')
    .eq('user_id', state.user.id).maybeSingle();
  if (error) throw error;
  if (data) { state.profile = data; return data; }
  const ins = await sb.from('profiles')
    .insert({ user_id: state.user.id, email: state.user.email, approved: false, is_admin: false })
    .select('user_id,email,approved,is_admin,created_at').single();
  if (ins.error) {
    // 并发重复建时再查一次
    const again = await sb.from('profiles')
      .select('user_id,email,approved,is_admin,created_at')
      .eq('user_id', state.user.id).maybeSingle();
    if (again.data) { state.profile = again.data; return again.data; }
    throw ins.error;
  }
  state.profile = ins.data;
  return ins.data;
}
async function loadAll() {
  const [recRes, setRes] = await Promise.all([
    sb.from('records').select('date,amounts,note,total').order('date'),
    sb.from('settings').select('ledger_name,account_names').maybeSingle()
  ]);
  if (recRes.error) throw recRes.error;
  if (setRes.error) throw setRes.error;
  if (setRes.data) {
    state.ledgerName = setRes.data.ledger_name || '李老师专属';
    if (Array.isArray(setRes.data.account_names) && setRes.data.account_names.length)
      state.accountNames = setRes.data.account_names;
  }
  state.days = (recRes.data || []).map(r => ({
    date: r.date, note: r.note || '',
    amounts: Array.isArray(r.amounts) ? r.amounts.map(Number) : []
  }));
  state.byDate = Object.fromEntries(state.days.map(d => [d.date, d]));
}
async function saveSettings() {
  const { error } = await sb.from('settings').upsert({
    user_id: state.user.id, ledger_name: state.ledgerName,
    account_names: state.accountNames, updated_at: new Date().toISOString()
  });
  if (error) throw error;
}
async function upsertRecords(records) {
  for (let i = 0; i < records.length; i += 200) {
    const chunk = records.slice(i, i + 200).map(r => ({
      user_id: state.user.id, date: r.date, amounts: r.amounts,
      note: r.note || '', total: r.total, updated_at: new Date().toISOString()
    }));
    const { error } = await sb.from('records').upsert(chunk, { onConflict: 'user_id,date' });
    if (error) throw error;
  }
}
function monthDays(month) { return state.days.filter(d => d.date.startsWith(month)); }
function yearDays(year) { return state.days.filter(d => d.date.startsWith(String(year))); }

// ---------- 登录页 ----------
// 防刷：登录/注册失败累计 3 次后必须过图形验证码（本地生成，免费无外部服务）。
// 失败次数存 localStorage，刷新页面也绕不过；登录成功清零。
const LOGIN_FAIL_KEY = 'ledger-login-fails';
function loginFails() {
  try { return Math.max(0, Number(localStorage.getItem(LOGIN_FAIL_KEY)) || 0); } catch (e) { return 0; }
}
function setLoginFails(n) {
  try { n > 0 ? localStorage.setItem(LOGIN_FAIL_KEY, String(n)) : localStorage.removeItem(LOGIN_FAIL_KEY); } catch (e) {}
}
function renderLogin(msg) {
  $('#tabbar').hidden = true; setTitle();
  if (!configOk) {
    $('#view').innerHTML = `<div class="login-wrap"><div class="card">
      <div class="section-title">还没配置数据库</div>
      <p class="hint">这个网页需要先连上你自己的 Supabase 免费数据库才能记账。
      按 README.md 的步骤注册 Supabase、建表，然后把 Project URL 和 anon key 填进
      <b>config.js</b>（或者把这两个值发给小艾帮你填），重新部署后刷新本页即可。</p>
    </div></div>`;
    return;
  }
  $('#view').innerHTML = `<div class="login-wrap"><div class="card">
    <div class="section-title">登录收益记账</div>
    <div class="field"><label>邮箱</label><input type="email" id="login-email" autocomplete="email" placeholder="you@example.com"></div>
    <div class="field"><label>密码</label><input type="password" id="login-pass" autocomplete="current-password" placeholder="至少 6 位"></div>
    <div class="field" id="captcha-field" hidden><label>验证码（输错多次，填对才能继续）</label>
      <div class="captcha-row">
        <input type="text" id="login-captcha" autocomplete="off" autocapitalize="characters" placeholder="填右边4个字符">
        <canvas id="captcha-canvas" width="120" height="44" title="点一下换一张"></canvas>
        <button type="button" class="btn" id="btn-captcha-refresh">换一张</button>
      </div></div>
    <div class="error" id="login-error">${esc(msg || '')}</div>
    <button class="btn btn-primary btn-block" id="btn-login">登录</button>
    <div class="btn-row"><button class="btn" id="btn-register">第一次用？注册账号</button></div>
    <p class="hint" style="margin-top:10px">账号只用来保护你自己的账，手机电脑用同一个邮箱登录即可同步。新注册账号需要管理员审核通过后才能记账。</p>
  </div></div>`;
  const creds = () => ({ email: $('#login-email').value.trim(), password: $('#login-pass').value });
  const showErr = e => { $('#login-error').textContent = e; };
  // 图形验证码：4 位字符画在 canvas 上（干扰线+旋转），答案只留在内存里
  let captchaAnswer = '';
  const drawCaptcha = () => {
    const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    captchaAnswer = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    const cv = $('#captcha-canvas'); if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#f7f5f0'; ctx.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < 5; i++) {
      ctx.strokeStyle = `hsl(${Math.random() * 360},45%,65%)`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(Math.random() * cv.width, Math.random() * cv.height);
      ctx.lineTo(Math.random() * cv.width, Math.random() * cv.height); ctx.stroke();
    }
    captchaAnswer.split('').forEach((ch, i) => {
      ctx.save();
      ctx.translate(18 + i * 28, 30 + (Math.random() * 6 - 3));
      ctx.rotate(Math.random() * 0.5 - 0.25);
      ctx.font = 'bold 26px Georgia, serif';
      ctx.fillStyle = `hsl(${Math.random() * 360},55%,32%)`;
      ctx.textAlign = 'center'; ctx.fillText(ch, 0, 0);
      ctx.restore();
    });
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = `hsl(${Math.random() * 360},45%,60%)`;
      ctx.fillRect(Math.random() * cv.width, Math.random() * cv.height, 2, 2);
    }
    const inp = $('#login-captcha'); if (inp) inp.value = '';
  };
  const captchaNeeded = () => loginFails() >= 3;
  const syncCaptcha = () => {
    const need = captchaNeeded();
    $('#captcha-field').hidden = !need;
    if (need) drawCaptcha();
  };
  // 验证码没过就不发请求；错了换一张
  const passCaptcha = () => {
    if (!captchaNeeded()) return true;
    const v = ($('#login-captcha').value || '').trim().toUpperCase();
    if (v && v === captchaAnswer) return true;
    showErr('验证码不对，填对右边4个字符再继续');
    drawCaptcha(); $('#login-captcha').focus();
    return false;
  };
  const noteFail = () => { setLoginFails(loginFails() + 1); syncCaptcha(); };
  $('#btn-captcha-refresh').onclick = drawCaptcha;
  $('#captcha-canvas').onclick = drawCaptcha;
  syncCaptcha();
  $('#btn-login').onclick = async () => {
    const { email, password } = creds();
    if (!email || !password) return showErr('请填邮箱和密码');
    if (!passCaptcha()) return;
    $('#btn-login').disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $('#btn-login').disabled = false;
    if (error) { noteFail(); showErr('登录失败：' + error.message + (captchaNeeded() ? '（已输错多次，请填验证码）' : '')); }
    else setLoginFails(0);
  };
  $('#btn-register').onclick = async () => {
    const { email, password } = creds();
    if (!email || password.length < 6) return showErr('请填邮箱，密码至少 6 位');
    if (!passCaptcha()) return;
    $('#btn-register').disabled = true;
    const { data, error } = await sb.auth.signUp({ email, password });
    $('#btn-register').disabled = false;
    if (error) { noteFail(); return showErr('注册失败：' + error.message + (captchaNeeded() ? '（已输错多次，请填验证码）' : '')); }
    setLoginFails(0);
    if (!data.session) showErr('注册成功！请去邮箱点确认链接，然后回来登录。（如果不想收确认邮件，可在 Supabase 后台关闭邮箱确认，见 README）');
  };
  $('#login-pass').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-login').click(); });
  $('#login-captcha').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-login').click(); });
}

// ---------- 通用片段 ----------
function accountBarRows(sum) {
  return state.accountNames.map((name, i) => {
    const total = sum.byAccount[i] || 0;
    const share = sum.total > 0 ? total / sum.total : 0;
    return `<div class="row-line"><span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>
      <div class="row-main"><div class="row-title">${esc(name)}</div>
      <div class="bar"><div style="width:${(share * 100).toFixed(1)}%;background:${COLORS[i % COLORS.length]}"></div></div></div>
      <div class="row-amt">${money(total)}<div class="pct">${(share * 100).toFixed(1)}%</div></div></div>`;
  }).join('');
}
function switcher(title, prevFn, nextFn, extra) {
  return `<div class="switcher"><button class="btn" data-act="${prevFn}">‹</button>
    <div class="title">${esc(title)}</div>${extra || ''}
    <button class="btn" data-act="${nextFn}">›</button></div>`;
}
function downloadCsv(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

// ---------- 记账页 ----------
function loadEntry() {
  const d = state.byDate[state.entryDate];
  state.entryValues = state.accountNames.map((_, i) => {
    const v = d ? Number((d.amounts || [])[i] || 0) : 0;
    return v ? String(v) : '';
  });
  state.entryNote = d ? (d.note || '') : '';
  state.saveStatus = d ? '已保存过，改完再点保存' : '';
}
function entryTotal() { return round2(state.entryValues.reduce((s, v) => s + (Number(v) || 0), 0)); }
function renderEntry() {
  const date = state.entryDate, dt = parseDate(date), isToday = date === todayStr();
  const gaps = state.gapDismissed ? [] : gapDays(state.byDate, todayStr());
  const rows = state.accountNames.map((name, i) => {
    const a = avg7(state.byDate, date, i);
    return `<div class="entry-row"><span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>
      <div class="entry-name"><div class="nm">${esc(name)}</div>
      <div class="avg">${a != null ? '近7天均 ' + fmtMoney(a) : ''}</div></div>
      <input type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00"
        enterkeyhint="${i < state.accountNames.length - 1 ? 'next' : 'done'}"
        data-entry="${i}" value="${esc(state.entryValues[i] || '')}"></div>`;
  }).join('');
  $('#view').innerHTML = `
    <p class="subtitle">每晚把每个号抢到的金额填进来，合计自己算。</p>
    ${gaps.length ? `<div class="gap-banner">
      <span>最近 7 天有 ${gaps.length} 天没填</span>
      <button class="link-btn" data-act="gap-toggle">${state.gapOpen ? '收起' : '查看'}</button>
      <button class="link-btn" data-act="gap-dismiss" style="float:right">关闭</button>
      ${state.gapOpen ? `<div class="gap-days">${gaps.map(g =>
        `<button class="chip" data-gap="${g.date}">${g.label}${g.hasNote ? '（有备注）' : ''}</button>`).join('')}</div>` : ''}
    </div>` : ''}
    <div class="date-row">
      <button class="btn" data-act="entry-prev">‹</button>
      <div class="date-label">${dt.getMonth() + 1}月${dt.getDate()}日 周${WEEK[dt.getDay()]}${isToday ? '（今天）' : ''}</div>
      <button class="btn" data-act="entry-next">›</button>
      ${isToday ? '' : '<button class="btn" data-act="entry-today">今天</button>'}
      <input type="date" id="entry-date-picker" value="${date}">
    </div>
    <div class="card">${rows}
      <div class="btn-row"><button class="btn" data-act="entry-clear">清空</button></div>
    </div>
    <div class="card">
      <div class="field" style="margin:0"><label>备注</label>
      <input type="text" id="entry-note" placeholder="比如：休息" value="${esc(state.entryNote)}">
      <div class="presets">${PRESETS.map(p =>
        `<button class="chip ${state.entryNote === p ? 'on' : ''}" data-preset="${p}">${p}</button>`).join('')}</div></div>
    </div>
    <div class="entry-spacer"></div>
    <div class="total-bar"><div class="total-bar-inner">
      <span class="t-label">合计</span><span class="t-value" id="entry-total">${money(entryTotal())}</span>
      <span class="save-status" id="save-status">${esc(state.saveStatus)}</span>
      <button class="btn btn-primary" data-act="entry-save" style="padding:11px 26px;font-size:16px">保存</button>
    </div></div>`;
  const entryInputs = [...document.querySelectorAll('[data-entry]')];
  entryInputs.forEach((inp, idx) => {
    inp.addEventListener('input', () => {
      state.entryValues[Number(inp.dataset.entry)] = inp.value;
      $('#entry-total').textContent = money(entryTotal());
      state.saveStatus = ''; $('#save-status').textContent = '';
    });
    inp.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const next = entryInputs[idx + 1] || $('#entry-note');
      if (next) { next.focus(); if (next.select) next.select(); }
    });
  });
  $('#entry-note').addEventListener('input', e => { state.entryNote = e.target.value; });
  $('#entry-note').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const saveBtn = document.querySelector('[data-act="entry-save"]');
    if (saveBtn) saveBtn.focus();
  });
  $('#entry-date-picker').addEventListener('change', e => {
    if (e.target.value) { state.entryDate = e.target.value; loadEntry(); render(); }
  });
}
async function saveEntry() {
  const amounts = state.accountNames.map((_, i) => round2(Number(state.entryValues[i]) || 0));
  const total = dayTotal({ amounts }), note = state.entryNote.trim();
  try {
    if (total <= 0 && !note) {
      const { error } = await sb.from('records').delete().eq('date', state.entryDate);
      if (error) throw error;
      toast('已清空这一天');
    } else {
      await upsertRecords([{ date: state.entryDate, amounts, note, total }]);
      toast('已保存 ' + money(total));
    }
    await loadAll(); loadEntry(); render();
  } catch (e) { toast('保存失败：' + e.message); }
}

// ---------- 看板 ----------
function renderDashboard() {
  const month = state.dashMonth, [y, m] = month.split('-').map(Number);
  const sum = summarize(monthDays(month), state.accountNames.length);
  const prevSum = summarize(monthDays(shiftMonth(month, -1)), state.accountNames.length);
  const yearSum = summarize(yearDays(y), state.accountNames.length);
  const selDate = state.selectedCalDay && state.selectedCalDay.startsWith(month)
    ? state.selectedCalDay
    : (month === todayStr().slice(0, 7) ? todayStr() : '');
  const selDay = selDate ? state.byDate[selDate] : null;
  const selTotal = selDay ? dayTotal(selDay) : 0;
  const selLabel = selDate === todayStr() ? '今日收益'
    : selDate ? `${Number(selDate.slice(5, 7))}月${Number(selDate.slice(8, 10))}日收益` : '当日收益';
  const uptoDays = selDate ? monthDays(month).filter(d => d.date <= selDate) : monthDays(month);
  const uptoSum = summarize(uptoDays, state.accountNames.length);
  const participants = selDay ? (selDay.amounts || []).filter(v => Number(v) > 0).length : 0;
  const daySum = summarize(selDay ? [selDay] : [], state.accountNames.length);
  const change = prevSum.total > 0 ? (sum.total - prevSum.total) / prevSum.total : null;
  const daysInMonth = new Date(y, m, 0).getDate();
  const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 周一为第一列
  let cells = '';
  for (let i = 0; i < firstDow; i++) cells += '<div class="cal-cell blank"></div>';
  for (let d = 1; d <= daysInMonth; d++) {
    const date = `${month}-${pad(d)}`, rec = state.byDate[date];
    const t = rec ? dayTotal(rec) : 0, note = rec ? rec.note : '';
    const cls = ['cal-cell', date === todayStr() ? 'today' : '',
      sum.bestDay && sum.bestDay.date === date ? 'best' : '',
      note && t <= 0 ? 'noted' : '', state.selectedCalDay === date ? 'selected' : ''].join(' ');
    const amtText = t > 0 ? fmtMoney(t) : (note ? esc(note) : '');
    cells += `<div class="${cls}" data-cal="${date}"><div class="d">${d}</div><div class="amt">${amtText}</div></div>`;
  }
  $('#view').innerHTML = `
    ${switcher(`${y}年${m}月`, 'dash-prev', 'dash-next',
      month === todayStr().slice(0, 7) ? '' : '<button class="btn" data-act="dash-this">本月</button>')}
    <div class="dark-card"><div class="label">本月总收益</div><div class="big">${money(sum.total)}</div>
      <div class="dark-grid">
        <div><div class="label">今年累计</div><div class="v gold">${money(yearSum.total)}</div></div>
        <div><div class="label">环比上月（${money(prevSum.total)}）</div>
          <div class="v ${change == null ? '' : change >= 0 ? 'pos' : 'neg'}">${change == null ? '—' : (change >= 0 ? '+' : '') + (change * 100).toFixed(1) + '%'}</div></div>
      </div></div>
    <div class="stat-grid">
      <div class="stat-card"><div class="label">${selLabel}</div><div class="value">${money(selTotal)}</div>
        <div class="sub">${selDay && selDay.note ? esc(selDay.note) : ''}</div></div>
      <div class="stat-card"><div class="label">日均${selDate ? '（截至当日）' : ''}</div><div class="value">${money(uptoSum.avg)}</div>
        <div class="sub">${money(uptoSum.total)} ÷ ${uptoSum.activeDays}天</div></div>
      <div class="stat-card"><div class="label">最佳单日${selDate ? '（截至当日）' : ''}</div><div class="value">${uptoSum.bestDay ? money(uptoSum.bestDay.total) : '¥0.00'}</div>
        <div class="sub">${uptoSum.bestDay ? `${Number(uptoSum.bestDay.date.slice(5, 7))}月${Number(uptoSum.bestDay.date.slice(8, 10))}日` : ''}</div></div>
      <div class="stat-card"><div class="label">参与账号（当日）</div><div class="value">${participants}/${state.accountNames.length}</div></div>
    </div>
    <div class="card"><div class="cal-head">${['一', '二', '三', '四', '五', '六', '日'].map(w => `<div>周${w}</div>`).join('')}</div>
      <div class="cal-grid">${cells}</div>
      <p class="hint">点选日期，再点一次跳到记账页补填。</p></div>
    <div class="section-title">各账号${selDate ? `${Number(selDate.slice(5, 7))}月${Number(selDate.slice(8, 10))}日` : '本月'}</div>
    <div class="card">${accountBarRows(selDate ? daySum : sum)}</div>`;
}

// ---------- 总览（月度看板） ----------
function monthlySums(year) {
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${pad(i + 1)}`;
    return { month, m: i + 1, sum: summarize(monthDays(month), state.accountNames.length) };
  });
}
function renderOverview() {
  const year = state.overviewYear;
  const months = monthlySums(year);
  const yearSum = summarize(yearDays(year), state.accountNames.length);
  const bestMonth = months.reduce((b, x) => x.sum.total > (b ? b.sum.total : 0) ? x : b, null);
  const curMonth = todayStr().slice(0, 7);
  const rows = months.map(({ month, m, sum }) => {
    const share = yearSum.total > 0 ? sum.total / yearSum.total : 0;
    const open = state.expandedMonths.has(month);
    const detail = open ? `<div class="month-detail">
      ${state.accountNames.map((name, i) => `<div><span>${esc(name)}（${sum.accountDays[i]}天）</span><span>${money(sum.byAccount[i] || 0)}</span></div>`).join('')}
      <div><span>进账天数</span><span>${sum.activeDays} 天</span></div></div>` : '';
    return `<div class="month-row ${month === curMonth ? 'current' : ''}" data-month="${month}">
      <div class="row-line"><div class="row-main">
        <div class="row-title">${m}月${month === curMonth ? '（本月）' : ''} ${open ? '▾' : '▸'}</div>
        <div class="bar"><div style="width:${(share * 100).toFixed(1)}%;background:${COLORS[(m - 1) % COLORS.length]}"></div></div></div>
        <div class="row-amt">${money(sum.total)}<div class="pct">${(share * 100).toFixed(1)}%</div></div></div>
      ${detail}</div>`;
  }).join('');
  $('#view').innerHTML = `
    ${switcher(`${year}年 · 月度看板`, 'ov-prev', 'ov-next')}
    <div class="dark-card"><div class="label">全年总收益</div><div class="big">${money(yearSum.total)}</div>
      <div class="dark-grid">
        <div><div class="label">全年日均</div><div class="v gold">${money(yearSum.avg)}</div></div>
        <div><div class="label">进账天数</div><div class="v">${yearSum.activeDays} 天</div></div>
        <div><div class="label">最佳单月</div><div class="v">${bestMonth && bestMonth.sum.total > 0 ? bestMonth.m + '月 ' + money(bestMonth.sum.total) : '—'}</div></div>
      </div></div>
    <div class="card">${rows}</div>
    <button class="btn btn-green btn-block" data-act="export-year">导出 ${year} 年全年 CSV</button>
    <p class="hint" style="margin-top:8px">点月份可展开各账号明细。</p>`;
}

// ---------- 年度 ----------
function renderYear() {
  const year = state.yearYear;
  const months = monthlySums(year);
  const yearSum = summarize(yearDays(year), state.accountNames.length);
  const maxMonth = Math.max(0, ...months.map(x => x.sum.total));
  const trend = months.map(({ m, sum }) => `
    <div class="col"><div class="colbar ${sum.total === maxMonth && maxMonth > 0 ? 'best' : ''}"
      style="height:${maxMonth > 0 ? Math.max(2, sum.total / maxMonth * 100) : 2}%"></div>
      <div class="collabel">${m}月</div></div>`).join('');
  const acctRows = state.accountNames.map((name, i) => {
    const total = yearSum.byAccount[i] || 0, days = yearSum.accountDays[i] || 0;
    let bestM = null;
    months.forEach(({ m, sum }) => { const v = sum.byAccount[i] || 0; if (v > 0 && (!bestM || v > bestM.v)) bestM = { m, v }; });
    return { name, i, total, days, avg: days ? round2(total / days) : 0, bestM,
      share: yearSum.total > 0 ? total / yearSum.total : 0 };
  }).sort((a, b) => b.total - a.total).map(a => `
    <div class="row-line"><span class="dot" style="background:${COLORS[a.i % COLORS.length]}"></span>
      <div class="row-main"><div class="row-title">${esc(a.name)}</div>
        <div class="row-sub">有效 ${a.days} 天 · 日均 ${money(a.avg)}${a.bestM ? ` · 最佳 ${a.bestM.m}月 ${money(a.bestM.v)}` : ''}</div>
        <div class="bar"><div style="width:${(a.share * 100).toFixed(1)}%;background:${COLORS[a.i % COLORS.length]}"></div></div></div>
      <div class="row-amt">${money(a.total)}<div class="pct">${(a.share * 100).toFixed(1)}%</div></div></div>`).join('');
  $('#view').innerHTML = `
    ${switcher(`${year}年`, 'yr-prev', 'yr-next')}
    <div class="dark-card"><div class="label">全年总收益</div><div class="big">${money(yearSum.total)}</div>
      <div class="dark-grid">
        <div><div class="label">全年日均（总收益÷有效天）</div><div class="v gold">${money(yearSum.avg)}</div></div>
        <div><div class="label">有效收益天数</div><div class="v">${yearSum.activeDays} 天</div></div>
        <div><div class="label">最佳单日</div><div class="v">${yearSum.bestDay
          ? `${Number(yearSum.bestDay.date.slice(5, 7))}月${Number(yearSum.bestDay.date.slice(8, 10))}日 ${money(yearSum.bestDay.total)}` : '—'}</div></div>
      </div></div>
    ${yearSum.total > 0 ? `
    <div class="section-title">月度趋势</div>
    <div class="card"><div class="trend">${trend}</div></div>
    <div class="section-title">各账号年度表现</div>
    <div class="card">${acctRows}</div>`
    : '<div class="empty">这一年还没有记录，去记账页填第一笔吧。</div>'}`;
}

// ---------- 设置 ----------
function renderSettings() {
  $('#view').innerHTML = `
    <div class="card"><div class="section-title">账本</div>
      <div class="field"><label>账本名称</label>
        <input type="text" id="set-ledger-name" value="${esc(state.ledgerName)}"></div>
      <div class="field" style="margin:0"><label>当前登录邮箱</label>
        <div>${esc(state.user.email)}</div></div>
    </div>
    <div class="card"><div class="section-title">账号名称</div>
      ${state.accountNames.map((name, i) => `
        <div class="acct-edit"><span class="dot" style="background:${COLORS[i % COLORS.length]}"></span>
        <input type="text" data-acct="${i}" value="${esc(name)}"></div>`).join('')}
      <div class="btn-row">
        <button class="btn" data-act="acct-add">＋ 添加账号</button>
        <button class="btn btn-primary" data-act="settings-save">保存设置</button>
      </div>
      <p class="hint" style="margin-top:8px">改名不影响已有金额（按顺序对应）。新加的账号排在最后。</p>
    </div>
    <div class="card"><div class="section-title">导入历史数据</div>
      <p class="hint">支持宽表 CSV（日期,合计,备注,号1,号2…），同日期会覆盖。选文件或把内容粘贴到下面。</p>
      <div class="field" style="margin-top:10px"><input type="file" id="import-file" accept=".csv,.txt,.json"></div>
      <div class="field"><textarea id="import-text" placeholder="或在这里粘贴 CSV 内容"></textarea></div>
      <button class="btn btn-green btn-block" data-act="import-run">导入</button>
      <div class="hint" id="import-status" style="margin-top:8px"></div>
    </div>
    <div class="card"><div class="section-title">备份与账号</div>
      <div class="btn-row" style="margin:0">
        <button class="btn" data-act="export-all">导出全部 CSV</button>
        <button class="btn" data-act="logout">退出登录</button>
      </div>
      <p class="hint" style="margin-top:8px">建议每月导出一份 CSV 存好，云端数据也有个本地备份。</p>
    </div>`;
  $('#import-file').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    $('#import-text').value = await f.text();
    $('#import-status').textContent = `已读取 ${f.name}，点「导入」确认写入。`;
  });
}
async function runImport() {
  const status = $('#import-status');
  try {
    const parsed = parseImport($('#import-text').value);
    const { records, accountNames } = importToRecords(parsed, state.accountNames);
    if (!records.length) { status.textContent = '没有可导入的记录（金额为 0 且无备注的天会跳过）。'; return; }
    status.textContent = `正在导入 ${records.length} 天…`;
    if (accountNames.length !== state.accountNames.length) {
      state.accountNames = accountNames; await saveSettings();
    }
    await upsertRecords(records);
    await loadAll(); loadEntry();
    status.textContent = `导入完成：${records.length} 天（${records[0].date} 至 ${records[records.length - 1].date}）。`;
    toast('导入完成');
  } catch (e) { status.textContent = '导入失败：' + e.message; }
}

// ---------- 等待审核页 ----------
function renderWaiting() {
  $('#tabbar').hidden = true; setTitle();
  $('#view').innerHTML = `<div class="login-wrap"><div class="card">
    <div class="section-title">等待管理员审核</div>
    <p class="hint">你的账号（${esc(state.user.email)}）已提交申请，管理员批准后就能开始记账。
    批准前看不到也记不了任何账。</p>
    <div class="btn-row">
      <button class="btn btn-green" data-act="approval-refresh">刷新状态</button>
      <button class="btn" data-act="logout">退出登录</button>
    </div>
  </div></div>`;
}

// ---------- 管理员审核页 ----------
function fmtTime(s) {
  const d = new Date(s);
  return isNaN(d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
async function loadProfiles() {
  const { data, error } = await sb.from('profiles')
    .select('user_id,email,approved,is_admin,created_at').order('created_at');
  if (error) throw error;
  state.profiles = data || [];
}
function profileRow(p, buttons) {
  const isSelf = p.user_id === state.user.id;
  return `<div class="admin-row">
    <div class="admin-main">
      <div class="row-title">${esc(p.email || '(无邮箱)')}${p.is_admin ? '（管理员）' : ''}${isSelf ? '（自己）' : ''}</div>
      <div class="row-sub">注册于 ${esc(fmtTime(p.created_at))}</div>
    </div>
    <div class="admin-btns">${buttons}</div>
  </div>`;
}
function renderAdmin() {
  const pending = state.profiles.filter(p => !p.approved);
  const approved = state.profiles.filter(p => p.approved);
  $('#view').innerHTML = `
    <div class="section-title">注册审核</div>
    <div class="card"><div class="section-title">待审核（${pending.length}）</div>
      ${pending.length ? pending.map(p => profileRow(p, `
        <button class="btn btn-green" data-admin-act="approve" data-uid="${esc(p.user_id)}">批准</button>
        <button class="btn" data-admin-act="reject" data-uid="${esc(p.user_id)}">拒绝</button>`)).join('')
      : '<p class="hint">没有待审核的申请。</p>'}
    </div>
    <div class="card"><div class="section-title">已批准（${approved.length}）</div>
      ${approved.length ? approved.map(p => profileRow(p,
        p.user_id === state.user.id
          ? '<span class="hint">不能停用自己</span>'
          : `<button class="btn" data-admin-act="disable" data-uid="${esc(p.user_id)}">停用</button>`)).join('')
      : '<p class="hint">还没有已批准的用户。</p>'}
    </div>
    <p class="hint">停用后对方登录只能看到等待审核页，已记的账保留，重新批准即可恢复。
    拒绝会删掉对方的申请，对方再登录会重新提交申请。</p>`;
}
async function adminAction(act, uid) {
  const target = state.profiles.find(p => p.user_id === uid);
  const email = target ? target.email : '';
  try {
    if (act === 'approve') {
      const { error } = await sb.from('profiles').update({ approved: true }).eq('user_id', uid);
      if (error) throw error;
      toast(`已批准 ${email}`);
    } else if (act === 'disable') {
      if (uid === state.user.id) return toast('不能停用自己');
      if (!confirm(`停用 ${email}？对方将不能记账，已记的账保留。`)) return;
      const { error } = await sb.from('profiles').update({ approved: false }).eq('user_id', uid);
      if (error) throw error;
      toast(`已停用 ${email}，可在待审核里重新批准`);
    } else if (act === 'reject') {
      if (!confirm(`拒绝 ${email} 的申请？对方再登录会重新提交申请。`)) return;
      const { error } = await sb.from('profiles').delete().eq('user_id', uid);
      if (error) throw error;
      toast(`已拒绝 ${email}`);
    }
    await loadProfiles(); renderAdmin();
  } catch (e) { toast('操作失败：' + e.message); }
}

// ---------- 路由与事件 ----------
function render() {
  setTitle();
  const adminTab = $('#tab-admin');
  if (adminTab) adminTab.hidden = !(state.profile && state.profile.is_admin);
  document.querySelectorAll('#tabbar button').forEach(b =>
    b.classList.toggle('on', b.dataset.tab === state.tab));
  ({ entry: renderEntry, dashboard: renderDashboard, overview: renderOverview,
     year: renderYear, settings: renderSettings, admin: renderAdmin })[state.tab]();
  window.scrollTo(0, 0);
}
document.querySelectorAll('#tabbar button').forEach(b => {
  b.onclick = async () => {
    state.tab = b.dataset.tab;
    if (state.tab === 'admin') {
      $('#view').innerHTML = '<div class="loading">正在加载申请列表…</div>';
      try { await loadProfiles(); } catch (e) { toast('加载失败：' + e.message); }
    }
    render();
  };
});
document.addEventListener('click', async e => {
  const adminBtn = e.target.closest('[data-admin-act]');
  if (adminBtn) {
    adminBtn.disabled = true;
    await adminAction(adminBtn.dataset.adminAct, adminBtn.dataset.uid);
    return;
  }
  const cal = e.target.closest('[data-cal]');
  if (cal) {
    const date = cal.dataset.cal;
    if (state.selectedCalDay === date) {
      state.entryDate = date; loadEntry(); state.tab = 'entry';
    } else state.selectedCalDay = date;
    render(); return;
  }
  const gap = e.target.closest('[data-gap]');
  if (gap) { state.entryDate = gap.dataset.gap; loadEntry(); render(); return; }
  const preset = e.target.closest('[data-preset]');
  if (preset) { state.entryNote = preset.dataset.preset; renderEntry(); return; }
  const monthRow = e.target.closest('[data-month]');
  if (monthRow && state.tab === 'overview') {
    const m = monthRow.dataset.month;
    state.expandedMonths.has(m) ? state.expandedMonths.delete(m) : state.expandedMonths.add(m);
    render(); return;
  }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act) return;
  const go = (tab) => { if (tab) state.tab = tab; render(); };
  switch (act) {
    case 'entry-prev': state.entryDate = addDays(state.entryDate, -1); loadEntry(); go(); break;
    case 'entry-next': state.entryDate = addDays(state.entryDate, 1); loadEntry(); go(); break;
    case 'entry-today': state.entryDate = todayStr(); loadEntry(); go(); break;
    case 'entry-clear':
      state.entryValues = state.accountNames.map(() => ''); state.entryNote = ''; renderEntry(); break;
    case 'entry-save': e.target.disabled = true; await saveEntry(); break;
    case 'gap-toggle': state.gapOpen = !state.gapOpen; renderEntry(); break;
    case 'gap-dismiss': state.gapDismissed = true; renderEntry(); break;
    case 'dash-prev': state.dashMonth = shiftMonth(state.dashMonth, -1); go(); break;
    case 'dash-next': state.dashMonth = shiftMonth(state.dashMonth, 1); go(); break;
    case 'dash-this': state.dashMonth = todayStr().slice(0, 7); go(); break;
    case 'ov-prev': state.overviewYear--; go(); break;
    case 'ov-next': state.overviewYear++; go(); break;
    case 'yr-prev': state.yearYear--; go(); break;
    case 'yr-next': state.yearYear++; go(); break;
    case 'export-year':
      downloadCsv(`收益记账-${state.overviewYear}.csv`,
        toWideCsv(yearDays(state.overviewYear), state.accountNames)); toast('已导出'); break;
    case 'export-all':
      downloadCsv('收益记账-全部.csv', toWideCsv(state.days, state.accountNames)); toast('已导出'); break;
    case 'acct-add': {
      document.querySelectorAll('[data-acct]').forEach(inp =>
        state.accountNames[Number(inp.dataset.acct)] = inp.value.trim() || state.accountNames[Number(inp.dataset.acct)]);
      state.accountNames.push('号' + (state.accountNames.length + 1)); renderSettings(); break;
    }
    case 'settings-save': {
      state.ledgerName = $('#set-ledger-name').value.trim() || '李老师专属';
      document.querySelectorAll('[data-acct]').forEach(inp => {
        const v = inp.value.trim(); if (v) state.accountNames[Number(inp.dataset.acct)] = v;
      });
      try { await saveSettings(); setTitle(); toast('设置已保存'); }
      catch (err) { toast('保存失败：' + err.message); }
      break;
    }
    case 'import-run': e.target.disabled = true; await runImport(); e.target.disabled = false; break;
    case 'approval-refresh': e.target.disabled = true; await enterApp(); break;
    case 'logout': await sb.auth.signOut(); break;
  }
});

// ---------- 启动 ----------
async function boot() {
  if (!sb) { renderLogin(); return; }
  const { data } = await sb.auth.getSession();
  state.user = data.session ? data.session.user : null;
  sb.auth.onAuthStateChange(async (_event, session) => {
    const was = state.user && state.user.id;
    state.user = session ? session.user : null;
    if (state.user && state.user.id !== was) await enterApp();
    if (!state.user) { state.profile = null; state.profiles = []; renderLogin(); }
  });
  if (state.user) await enterApp(); else renderLogin();
}
async function enterApp() {
  $('#tabbar').hidden = true;
  $('#view').innerHTML = '<div class="loading">正在加载你的账…</div>';
  try {
    const profile = await ensureProfile();
    if (!profile.approved) { renderWaiting(); return; }
    $('#tabbar').hidden = false;
    await loadAll(); loadEntry();
    if (state.tab === 'admin' && !profile.is_admin) state.tab = 'entry';
    render();
  } catch (e) {
    $('#view').innerHTML = `<div class="card"><div class="section-title">加载失败</div>
      <p class="hint">${esc(e.message)}</p>
      <p class="hint">常见原因：还没在 Supabase 里执行 supabase-schema.sql 建表和
      supabase-approval.sql 开通审核，或 config.js 填错。按 README 检查后再刷新。</p>
      <div class="btn-row"><button class="btn" data-act="logout">退出登录</button></div></div>`;
  }
}
boot();
}
