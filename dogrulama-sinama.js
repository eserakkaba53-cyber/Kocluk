/* node dogrulama-sinama.js
   dogrulama.js'i ağa çıkmadan sınar: jeton yalnız giriş/kayıt/sıfırlama
   isteklerine eklenir, captcha hatası Türkçeleşir; jeton alınamazsa bir kez
   daha denenir ve neden kayda düşer; iki adımlı giriş kodu yalnız doğrulanmış
   faktörde ve aal1 oturumda sorar. Sonda hata.js'in hataYaz kapısı sınanır. */
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const giden = [], cizim = [], kayit = [], kaldirilan = [];
let faktorlu = false, kodlar = [], tsSira = [], say = 0, sonKimlik = 0;
const yanit = (govde, durum) => Promise.resolve(new Response(JSON.stringify(govde), { status: durum || 200 }));
const dogru = (kosul, ileti) => { say++; assert.ok(kosul, ileti); };
const esit = (a, b, ileti) => { say++; assert.deepStrictEqual(a, b, ileti); };
const uyar = (metin, desen, ileti) => { say++; assert.match(metin, desen, ileti); };
const kayitYaz = (m, k) => kayit.push([m, k]);
const ctx = {
  location: { protocol: 'https:', hostname: 'biyoser.com.tr' },
  document: { head: { appendChild() {} }, body: { appendChild() {} },
              createElement: () => ({ style: {}, remove() {} }) },
  /* tsSira: sıradaki çizimlerin sonucu ('hata' | 'desteksiz' | 'firlat'); boşsa jeton verir. */
  turnstile: { render: (kutu, o) => {
    const s = tsSira.shift();
    cizim.push(o.appearance);
    if (s === 'firlat') throw new Error('render patladı');
    setTimeout(() => s === 'hata' ? o['error-callback']('600010')
      : s === 'desteksiz' ? o['unsupported-callback']() : o.callback('JETON'), 0);
    return ++sonKimlik;
  }, remove(k) { kaldirilan.push(k); } },
  hataYaz: kayitYaz,
  console: { warn() {} },
  ikiAdimKodSor: () => Promise.resolve(kodlar.shift()),
  Response, Promise, JSON, Object, String, Error, setTimeout, atob,
  fetch: (u, a) => {
    u = String(u); giden.push([u, a && a.body]);
    if (/\/auth\/v1\/user$/.test(u)) return yanit({ factors: faktorlu ? [{ id: 'F1', factor_type: 'totp', status: 'verified' }] : [] });
    if (/challenge$/.test(u)) return yanit({ id: 'C1' });
    if (/verify$/.test(u)) return JSON.parse(a.body).code === '123456'
      ? yanit({ access_token: 'aal2-oturum' }) : yanit({ msg: 'Invalid TOTP code entered' }, 422);
    if (/signup/.test(u)) return yanit({ msg: 'captcha protection: request disallowed' }, 400);
    return yanit({});
  }
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/dogrulama.js', 'utf8'), ctx);
const jwt = aal => 'x.' + Buffer.from(JSON.stringify({ aal })).toString('base64url') + '.y';
const sifirla = () => { giden.length = cizim.length = kayit.length = kaldirilan.length = 0; };
const bekle = () => new Promise(c => setTimeout(c, 5));

(async () => {
  const U = 'https://x.supabase.co';
  const sifirlama = () => ctx.fetch(U + '/auth/v1/recover', { method: 'POST', body: '{"email":"a"}' });

  /* captcha jetonu */
  await ctx.fetch(U + '/auth/v1/token?grant_type=password', { method: 'POST', body: '{"email":"a"}' });
  await ctx.fetch(U + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: '{"refresh_token":"r"}' });
  await ctx.fetch(U + '/rest/v1/koclar', {});
  const r = await ctx.fetch(U + '/auth/v1/signup?redirect_to=x', { method: 'POST', body: '{"email":"a"}' });
  esit(JSON.parse(giden[0][1]).gotrue_meta_security, { captcha_token: 'JETON' });
  esit(giden[1][1], '{"refresh_token":"r"}');
  esit(giden[2][1], undefined);
  esit(JSON.parse(giden[3][1]).gotrue_meta_security, { captcha_token: 'JETON' });
  uyar((await r.json()).msg, /Bot doğrulaması/);
  esit(cizim, ['interaction-only', 'interaction-only'], 'ilk denemede kutu gizli, jeton gelince ikinci deneme yok');
  esit(kayit.length, 1, 'jetonlu istek reddedilince tek kayıt');
  uyar(kayit[0][0], /^Sunucu bot doğrulamasını reddetti \(jeton gönderildi\): .*captcha protection/);

  /* jeton alınamazsa bir kez daha, bu kez görünür kutuyla */
  sifirla(); tsSira = ['hata'];
  await sifirlama();
  esit(cizim, ['interaction-only', 'always'], 'ikinci denemede kutu görünür');
  esit(JSON.parse(giden[0][1]).gotrue_meta_security, { captcha_token: 'JETON' }, 'ikinci deneme geçerse jeton eklenir');
  esit(kayit.length, 1);
  uyar(kayit[0][0], /ikinci denemede geçti\. İlk deneme: Turnstile hata 600010$/);
  esit(kayit[0][1], 'dogrulama.js');

  sifirla(); tsSira = ['hata', 'desteksiz'];
  await sifirlama();
  esit(giden[0][1], '{"email":"a"}', 'iki deneme de olmazsa istek jetonsuz gider, kararı sunucu verir');
  esit(cizim.length, 2, 'en çok iki deneme');
  uyar(kayit[0][0], /alınamadı\. 1: Turnstile hata 600010 \| 2: Turnstile desteklenmeyen tarayıcı$/);

  sifirla(); tsSira = ['firlat', 'firlat'];
  await sifirlama();
  esit(giden[0][1], '{"email":"a"}', 'çizim patlarsa da istek gider');
  uyar(kayit[0][0], /1: Turnstile çizilemedi: render patladı \| 2: Turnstile çizilemedi: render patladı$/);

  await bekle(); sifirla(); tsSira = ['firlat'];   /* önceki durumların bekleyen temizliği bitsin */
  await sifirlama(); await bekle();
  esit(JSON.parse(giden[0][1]).gotrue_meta_security, { captcha_token: 'JETON' }, 'ilk çizim patlar, ikincisi jeton verir');
  esit(kaldirilan, [sonKimlik], 'kimliksiz remove çağrılmaz: yalnız ikinci bileşen, işi bitince kaldırılır');

  sifirla(); tsSira = ['hata', 'hata'];
  const r2 = await ctx.fetch(U + '/auth/v1/signup', { method: 'POST', body: '{"email":"a"}' });
  uyar((await r2.json()).msg, /Bot doğrulaması tamamlanamadı/);
  esit(kayit.length, 1, 'jetonsuz ret ikinci kez yazılmaz');
  uyar(kayit[0][0], /^Bot doğrulaması alınamadı/);

  sifirla(); tsSira = ['hata', 'hata']; delete ctx.hataYaz;
  await sifirlama();
  esit(giden[0][1], '{"email":"a"}', 'hata.js yüklü değilse akış bozulmaz');
  sifirla(); ctx.hataYaz = () => { throw new Error('kayıt patladı'); }; tsSira = ['hata', 'hata'];
  await sifirlama();
  esit(giden[0][1], '{"email":"a"}', 'kayıt patlarsa akış bozulmaz');
  ctx.hataYaz = kayitYaz; sifirla();

  /* iki adımlı giriş */
  esit(await ctx.ikiAdimTamamla(U, 'k', jwt('aal2')), null);
  esit(giden.length, 0, 'aal2 oturumda sunucuya sorulmaz');
  esit(await ctx.ikiAdimTamamla(U, 'k', jwt('aal1')), null, 'faktör yoksa kod sorulmaz');
  faktorlu = true; kodlar = ['000000', '123 456'];
  esit(await ctx.ikiAdimTamamla(U, 'k', jwt('aal1')), { access_token: 'aal2-oturum' });
  kodlar = [null];
  say++; await assert.rejects(ctx.ikiAdimTamamla(U, 'k', jwt('aal1')), /tamamlanmadı/);

  /* hata.js: hataYaz kapısı aynı süzgeç ve sınırlarla kayıt gönderir */
  const g2 = [];
  const c2 = {
    location: { pathname: '/Biyoloji/biyoloji-ogrenci-sunucu.html' },
    navigator: { userAgent: 'SINAMA' },
    addEventListener() {},
    fetch: (u, a) => { g2.push([String(u), JSON.parse(a.body)]); return Promise.resolve(new Response('')); },
    JSON, String, Promise
  };
  c2.window = c2;
  vm.createContext(c2);
  vm.runInContext(fs.readFileSync(__dirname + '/hata.js', 'utf8'), c2);
  esit(typeof c2.hataYaz, 'function');
  c2.hataYaz('Bot doğrulaması alınamadı. 1: Turnstile hata 110510 | 2: Turnstile hata 110510', 'dogrulama.js');
  c2.hataYaz('Bot doğrulaması alınamadı. 1: Turnstile hata 110510 | 2: Turnstile hata 110510', 'dogrulama.js');
  esit(g2.length, 1, 'aynı kayıt sayfa başına bir kez gider');
  uyar(g2[0][0], /\/rest\/v1\/rpc\/hata_yaz$/);
  esit(g2[0][1].p_mesaj, 'Bot doğrulaması alınamadı. 1: Turnstile hata 110510 | 2: Turnstile hata 110510');
  esit([g2[0][1].p_kaynak, g2[0][1].p_sayfa, g2[0][1].p_tarayici],
       ['dogrulama.js', '/Biyoloji/biyoloji-ogrenci-sunucu.html', 'SINAMA']);
  c2.hataYaz('kişi a@b.com yazdı', 'dogrulama.js');
  esit(g2[1][1].p_mesaj, 'kişi [e-posta] yazdı', 'e-posta maskelenir');

  console.log('dogrulama.js + hata.js: ' + say + ' denetim geçti');
})().catch(e => { console.error(e); process.exit(1); });
