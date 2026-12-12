/* (주)대동기업 — 인증형 입찰 자료실 공통 스크립트
 * 데이터는 PBKDF2(SHA-256)로 키를 만들고 AES-GCM으로 암호화해 두었습니다.
 * 비밀번호는 이 파일 어디에도 저장하지 않으며, 화면에서 입력받아 그 자리에서만 복호화합니다.
 */
(function () {
  'use strict';

  const B64 = {
    toBytes(b64) {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
  };

  async function deriveKey(password, salt, iter) {
    const enc = new TextEncoder();
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: iter || 310000, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
  }

  async function decrypt(payload, password) {
    if (!window.crypto || !crypto.subtle) {
      throw new Error('이 브라우저에서는 암호화 자료를 열 수 없습니다. 최신 브라우저로 열어 주세요.');
    }
    const key = await deriveKey(password, B64.toBytes(payload.salt), payload.iter);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: B64.toBytes(payload.iv) },
      key,
      B64.toBytes(payload.ct)
    );
    return JSON.parse(new TextDecoder().decode(plainBuf));
  }

  const won = (n) => (n === null || n === undefined || isNaN(n)) ? '—' : Math.round(n).toLocaleString('ko-KR');
  const pct = (v) => (Math.round(v * 1000) / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '');

  function daysLeft(deadline) {
    const m = /(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(deadline || '');
    if (!m) return null;
    const dt = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
    return dt - new Date();
  }

  function ddayLabel(deadline) {
    const diff = daysLeft(deadline);
    if (diff === null) return '';
    if (diff <= 0) return '마감';
    const days = Math.floor(diff / 86400000);
    if (days === 0) return 'D-' + Math.max(1, Math.ceil(diff / 3600000)) + '시간';
    return 'D-' + days;
  }

  /** 인증 게이트: 성공하면 onReady(data) */
  function mountGate(opts) {
    const form = document.getElementById(opts.formId);
    const input = document.getElementById(opts.inputId);
    const btn = document.getElementById(opts.buttonId);
    const msg = document.getElementById(opts.msgId);
    const gate = document.getElementById(opts.gateId);
    const content = document.getElementById(opts.contentId);

    async function tryOpen() {
      const pw = (input.value || '').trim();
      if (!pw) { msg.textContent = '비밀번호를 입력해 주세요.'; msg.className = 'gate-msg'; return; }
      btn.disabled = true;
      msg.textContent = '확인 중…';
      msg.className = 'gate-msg ok';
      try {
        const res = await fetch(opts.dataUrl, { cache: 'no-store' });
        if (!res.ok) throw new Error('자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
        const payload = await res.json();
        const data = await decrypt(payload, pw);
        gate.classList.add('hidden');
        content.classList.remove('hidden');
        msg.textContent = '';
        opts.onReady(data);
      } catch (err) {
        msg.textContent = (err && err.message && /불러오지|브라우저/.test(err.message))
          ? err.message
          : '비밀번호가 맞지 않습니다. 다시 확인해 주세요.';
        msg.className = 'gate-msg';
        input.value = '';
        input.focus();
      } finally {
        btn.disabled = false;
      }
    }

    form.addEventListener('submit', function (e) { e.preventDefault(); tryOpen(); });
    return { tryOpen };
  }

  /* ---------- 아파트(K-apt) 입찰가 제시 ---------- */
  // K-apt(공동주택) 입찰에는 조달청식 낙찰하한율 규정이 없습니다.
  // 적격심사 표준평가표의 입찰가격 배점(20~30점)은 '낮은순'이므로 사실상 최저가 경쟁입니다.
  // 따라서 아래 구간은 '예정가격(공고문 금액) 대비 실무 참고 투찰률'로만 쓰고, 원가 하한을 함께 봅니다.
  const APT_RATES = {
    lowest: { name: '최저낙찰', rates: { safe: 96.0, mid: 92.5, low: 89.0 } },
    score:  { name: '적격심사', rates: { safe: 96.5, mid: 93.5, low: 90.5 } }
  };

  function aptCalc(input) {
    // input: {base, unit:'total'|'month', months, mode, cost}
    let base = Number(input.base) || 0;
    const months = Math.max(1, Number(input.months) || 12);
    if (input.unit === 'month') base = base * months;
    const mode = APT_RATES[input.mode] ? input.mode : 'lowest';
    const r = APT_RATES[mode].rates;
    const make = (rate) => {
      const price = Math.floor(base * rate / 100);
      const vat = Math.round(price * 0.1);
      return { rate, price, vat, priceVat: price + vat };
    };
    const out = {
      base, months, mode, modeName: APT_RATES[mode].name,
      safe: make(r.safe), mid: make(r.mid), low: make(r.low)
    };
    const cost = Number(input.cost) || 0;
    if (cost > 0 && base > 0) {
      out.breakEvenRate = cost / base * 100;
      out.cost = cost;
      out.marginAtMid = base * r.mid / 100 - cost;
    }
    out.vatExemptLine = 5000000;            // 부가세 포함 500만 원
    out.vatExemptSupply = Math.floor(5000000 / 1.1); // 공급가액 기준 약 454.5만 원
    return out;
  }

  /* ---------- 공공입찰(나라장터·국방부·한전) 입찰가 제시 ---------- */
  const G2B_RATES = {
    pps_facility: { name: '조달청 시설분야용역(청소·경비·시설관리)', rate: 89.995, since: '2026-05-26', note: '기준율 93% · 기울기 5 · 통과 85점' },
    pps_facility_old: { name: '조달청 시설분야용역(2026-05-26 이전 공고)', rate: 87.995, since: '~2026-05-25', note: '기준율 91% · 기울기 5 · 통과 85점' },
    pps_general_low: { name: '조달청 일반용역 그 밖의 분야(고시금액 미만)', rate: 86.245, since: '2026-05-26', note: '기준율 90% · 기울기 4 · 통과 85점' },
    pps_general_high: { name: '조달청 일반용역 그 밖의 분야(고시금액 이상)', rate: 82.495, since: '2026-05-26', note: '기준율 90% · 기울기 2 · 통과 85점' },
    pps_sme: { name: '조달청 중소기업자간 경쟁 용역(SW·여객운송)', rate: 89.995, since: '2026-07-27', note: '종전 87.995%' },
    local_seoul: { name: '지자체 단순노무 용역(서울형 산식)', rate: 87.745, since: '행안부 예규', note: '기준율 88% · 기울기 20 · 통과 95점' },
    local_gyeonggi: { name: '지자체 단순노무 용역(경기도형 등)', rate: 87.995, since: '행안부 예규', note: '기준율 89% · 기울기 5 · 통과 95점' },
    local_tech_under2: { name: '지자체 기술·학술연구 용역(2억 미만)', rate: 87.745, since: '행안부 예규', note: '기준율 88% · 기울기 20 · 통과 95점' },
    mod_under_4_5: { name: '국방부 청소·검침·단순경비 등(고시금액 미만)', rate: 87.745, since: '국방부 기준', note: '통과 95점 · 입찰가격 90점' },
    mod_over_4_5: { name: '국방부 청소·검침·단순경비 등(5억 미만·고시금액 이상)', rate: 86.745, since: '국방부 기준', note: '통과 95점 · 입찰가격 70점' },
    mod_10_30: { name: '국방부 청소·검침·단순경비 등(10억~30억)', rate: 77.995, since: '국방부 기준', note: '통과 90점' },
    mod_30: { name: '국방부 일반(30억 이상)', rate: 72.995, since: '국방부 기준', note: '통과 85점' },
    custom: { name: '직접 입력(공고문 하한율)', rate: 87.745, since: '', note: '공고문에 적힌 값을 그대로 넣으세요' }
  };

  // 사정률(예정가격/기초금액) 구간: 국가기관 복수예가 ±2%, 지자체 ±3%
  function g2bCalc(input) {
    // input: {base, org:'state'|'local', rate, customRate, margin}
    const base = Number(input.base) || 0;
    const org = input.org === 'local' ? 'local' : 'state';
    let lower = Number(input.customRate);
    if (!lower || lower <= 0) lower = G2B_RATES[input.rate] ? G2B_RATES[input.rate].rate : 0;
    const spread = org === 'local' ? 3.0 : 2.0;
    // 사정률 시나리오: 보수적(낮게 잡음) · 표준 · 공격적(높게 잡음)
    const sach = { safe: 100 - spread * 0.5, mid: 100.0, low: 100 + spread * 0.25 };
    const scen = (sajung, margin) => {
      const est = base * sajung / 100;            // 예상 예정가격
      const price = Math.floor(est * (lower + margin) / 100);
      return {
        sajung, rate: lower + margin, price,
        vat: Math.round(price * 0.1), total: price + Math.round(price * 0.1),
        gap: price - Math.floor(est * lower / 100)
      };
    };
    return {
      base, org, lower, spread,
      safe: scen(sach.safe, 0.35),
      mid: scen(sach.mid, 0.15),
      low: scen(sach.low, 0.05),
      floor: Math.floor(base * (100 - spread) / 100 * lower / 100) // 최악(사정률 최저) 하한액
    };
  }

  window.DaedongBid = { decrypt, mountGate, won, pct, ddayLabel, daysLeft, aptCalc, g2bCalc, APT_RATES, G2B_RATES };
})();
