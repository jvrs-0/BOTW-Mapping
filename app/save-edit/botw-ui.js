/*
 * botw-ui.js — BOTW 存档修改 UI（TOTKmap 风格双栏 + 六模块）
 * 依赖：marc-file.js / botw-data.js / botw-core.js / botw-icons.js
 */
(function () {
  'use strict';

  var BotWSave = window.BotWSave;
  var DATA = window.BOTW_DATA;
  var ICONS = window.BOTW_ICONS;

  var save = null;
  var originalBytes = null;
  var fileName = 'game_data.sav';
  var fileSize = 0;
  var fileModified = 0;
  var saveSource = 'file';
  var savePath = '';
  var saveSlot = '';
  var loadedAt = 0;
  var state = {
    module: 'info',
    equipCat: 'weapons',
    equipCols: 2,
    itemCat: 'ingredient',
    foodCat: 'dish',
    itemSearch: '',
    foodSearch: '',
    teleportEnabled: false,
    teleportAutoMap: true,
    changeOpen: false
  };
  var teleportOriginal = null;
  // 载入时的原始存档对象（解析一次常驻），改动明细靠它对比，避免每次输入重解析 1MB
  var origSave = null;
  var origIndex = {};
  var toastTimer = null;

  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function clamp(n, min, max) {
    n = Number(n);
    if (!isFinite(n)) n = min;
    return Math.max(min, Math.min(max, Math.round(n)));
  }
  function num(v) { return Number(v) || 0; }
  function formatBytes(n) {
    n = Number(n) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return n + ' B';
  }
  function formatTime(ms) {
    if (!ms) return '—';
    try {
      return new Date(ms).toLocaleString('id-ID', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return '—'; }
  }
  function slotFromPath(path) {
    var m = String(path || '').match(/[\\/](\d+)[\\/]game_data\.sav$/i);
    return m ? m[1] : '';
  }

  function toast(msg, isErr, duration) {
    var t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.toggle('err', !!isErr);
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, duration || 2600);
  }

  function iconHtml(id, size, cls) {
    var st = ICONS && ICONS.iconStyle ? ICONS.iconStyle(id, size) : null;
    var style = (st
      ? 'background-image:' + st.backgroundImage + ';background-position:' + st.backgroundPosition + ';background-size:' + st.backgroundSize + ';background-repeat:no-repeat;'
      : '') +
      'width:' + size + 'px;height:' + size + 'px;';
    var fallback = st ? '' : esc((DATA.NAMES[id] || id || '?').charAt(0));
    return '<div class="' + cls + '" style="' + style + '">' + fallback + '</div>';
  }

  function moduleHead(no, title, desc, badges) {
    return '<div class="module-head">' +
      '<div><div class="mh-kicker">MODULE ' + no + '</div>' +
      '<h2>' + esc(title) + '</h2><p>' + desc + '</p></div>' +
      '<div class="mh-badges">' + (badges || '') + '</div></div>';
  }

  function statTile(label, value, unit) {
    return '<div class="stat-tile"><div class="st-label">' + esc(label) + '</div>' +
      '<div class="st-value">' + esc(value) + '<span class="st-unit">' + esc(unit || '') + '</span></div></div>';
  }

  function getDirty() {
    if (!save || !originalBytes) return 0;
    return save.countChangedFields(originalBytes);
  }

  /* ================= 改动明细 ================= */
  function fmtRupee(n) { return Number(n || 0).toLocaleString('id-ID'); }
  function posText(p) { return p.x.toFixed(2) + ' / ' + p.y.toFixed(2) + ' / ' + p.z.toFixed(2); }
  function qtyGroup(it) {
    if (it.cat === 'food') return 'Masakan & Obat';
    if (it.cat === 'ammo') return 'Panah';
    return 'Bahan & Item';
  }

  // 结构化改动清单（原始档 vs 当前档）；面板与导出摘要共用这一个数据源
  // 每一项带 undo()，支持「只撤销这一项」
  function collectChanges() {
    var out = [];
    if (!save || !origSave) return out;

    if (origSave.getRupees() !== save.getRupees()) {
      var ru = origSave.getRupees();
      out.push({
        g: 'Nilai Dasar', n: 'Rupee', from: fmtRupee(ru), to: fmtRupee(save.getRupees()),
        undo: function () { save.setRupees(ru); }
      });
    }
    if (origSave.getHearts() !== save.getHearts()) {
      var he = origSave.getHearts();
      out.push({
        g: 'Nilai Dasar', n: 'Batas Hati', from: he + ' hati', to: save.getHearts() + ' hati',
        undo: function () { save.setHearts(he); }
      });
    }
    if (origSave.getStaminaBits() !== save.getStaminaBits()) {
      var st = origSave.getStaminaBits();
      out.push({
        g: 'Nilai Dasar', n: 'Batas Stamina',
        from: BotWSave.staminaLabel(st), to: BotWSave.staminaLabel(save.getStaminaBits()),
        undo: function () { save.setStaminaBits(st); }
      });
    }

    save.items.forEach(function (it) {
      var o = origIndex[it.gi];
      var name = save.nameOf(it.id);
      // 克洛格特例新增的物品没有「原值」，不给撤销按钮
      if (!o) { out.push({ g: qtyGroup(it), n: name, from: '—', to: 'Baru ' + it.qty }); return; }

      if (o.qty !== it.qty) {
        var oq = o.qty;
        var undoQty = function () { save.setQuantity(it.gi, oq); it.qty = oq; };
        if (it.cat === 'weapons' || it.cat === 'bows' || it.cat === 'shields') {
          out.push({
            g: 'Penguatan Perlengkapan', n: name + ' Ketahanan',
            from: BotWSave.durabilityToPercent(oq) + '%',
            to: BotWSave.durabilityToPercent(it.qty) + '%',
            undo: undoQty
          });
        } else {
          out.push({ g: qtyGroup(it), n: name, from: String(oq), to: String(it.qty), undo: undoQty });
        }
      }
      if (o.flags !== it.flags || o.flagsV !== it.flagsV) {
        var of = o.flags, ov = o.flagsV;
        var undoMod = function () {
          save.setModifier(it.cat, it.local, of, ov);
          it.flags = of;
          it.flagsV = ov;
        };
        if (o.flags !== it.flags) {
          out.push({
            g: 'Penguatan Perlengkapan', n: name + ' Atribut Tambahan',
            from: BotWSave.modifierInfo(of).name,
            to: BotWSave.modifierInfo(it.flags).name,
            undo: undoMod
          });
        } else {
          out.push({
            g: 'Penguatan Perlengkapan', n: name + ' Nilai Atribut',
            from: String(ov), to: String(it.flagsV),
            undo: undoMod
          });
        }
      }
    });

    var op = origSave.getPosition(), np = save.getPosition();
    if (op && np && (op.x !== np.x || op.y !== np.y || op.z !== np.z)) {
      var ox = op.x, oy = op.y, oz = op.z;
      out.push({
        g: 'Teleportasi Koordinat', n: 'Koordinat', from: posText(op), to: posText(np),
        undo: function () {
          save.setPosition(ox, oy, oz);
          save.setMap(origSave.getMap(), origSave.getMapType());
          save.setTeleportEnabled(false);
          state.teleportEnabled = false;
        }
      });
    }
    if (origSave.getMap() !== save.getMap() || origSave.getMapType() !== save.getMapType()) {
      var om = origSave.getMap(), ot = origSave.getMapType();
      out.push({
        g: 'Teleportasi Koordinat', n: 'Kotak Peta', from: om || '—', to: save.getMap() || '—',
        undo: function () { save.setMap(om, ot); }
      });
    }
    return out;
  }

  function changePanelHtml(list) {
    if (!list.length) return '';
    var order = [], groups = {};
    list.forEach(function (c, i) {
      c._i = i;
      if (!groups[c.g]) { groups[c.g] = []; order.push(c.g); }
      groups[c.g].push(c);
    });
    var body = order.map(function (g) {
      return '<div class="cgroup">' + esc(g) + '</div>' + groups[g].map(function (c) {
        var btn = c.undo
          ? '<button type="button" class="c-undo" data-undo="' + c._i + '" title="Urungkan hanya item ini">Urungkan</button>'
          : '';
        return '<div class="citem"><span class="cn" title="' + esc(c.n) + '">' + esc(c.n) + '</span>' +
          '<span class="citem-right"><span class="cval">' + esc(c.from) + ' → ' + esc(c.to) + '</span>' + btn + '</span></div>';
      }).join('');
    }).join('');
    return '<div class="change-box' + (state.changeOpen ? ' open' : '') + '" id="changeBox">' +
      '<div class="change-head" id="changeHead" role="button" tabindex="0">Rincian Perubahan (<b>' + list.length + '</b>)' +
      '<span class="ch-hint">' + (state.changeOpen ? 'Ketuk untuk ciutkan' : 'Ketuk untuk buka / periksa / urungkan satuan') + '</span>' +
      '<span class="chev">›</span></div>' +
      '<div class="change-list">' + (state.changeOpen ? body : '') + '</div></div>';
  }

  // 只重绘明细面板，不碰模块内容 → 输入框焦点不丢
  function refreshChangePanel() {
    var slot = $('changeSlot');
    if (!slot) return;
    var list = collectChanges();
    var old = slot.querySelector('.change-list');
    var keep = old ? old.scrollTop : 0;
    slot.innerHTML = changePanelHtml(list);
    var box = slot.querySelector('.change-box');
    if (!box) return;
    var head = box.querySelector('.change-head');
    function toggle() { state.changeOpen = !state.changeOpen; refreshChangePanel(); }
    head.onclick = toggle;
    head.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };

    box.querySelectorAll('.c-undo').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var target = list[Number(btn.getAttribute('data-undo'))];
        if (!target || !target.undo) return;
        target.undo();
        // 重建当前模块让输入框回填，但保留滚动位置（撤销时不跳回顶部）
        renderModule(true);
        updateDirty();
        toast('Dibatalkan: ' + target.n);
      };
    });

    var ls = box.querySelector('.change-list');
    if (ls) ls.scrollTop = keep;
  }

  function typeLabel(id) {
    if (/^Weapon_Sword_/.test(id)) return 'Pedang Satu Tangan';
    if (/^Weapon_Lsword_/.test(id)) return 'Pedang Dua Tangan';
    if (/^Weapon_Spear_/.test(id)) return 'Tombak';
    if (/^Weapon_Bow_/.test(id)) return 'Busur';
    if (/^Weapon_Shield_/.test(id)) return 'Perisai';
    return 'Perlengkapan';
  }

  function itemCatOf(it) {
    if (it.cat === 'ammo') return 'arrow';
    if (it.cat !== 'materials') return null;
    var id = it.id;
    if (/^Item_(Fruit|Mushroom(Get)?|Plant(Get)?|Meat|FishGet|Material)_/.test(id) || id === 'BeeHome') return 'ingredient';
    if (/^Item_Enemy_/.test(id)) return 'monster';
    if (/^Item_Ore_/.test(id)) return 'ore';
    if (/^(Animal_Insect_|Item_InsectGet_)/.test(id)) return 'bug';
    return 'other';
  }

  var ITEM_CATS = [
    { id: 'ingredient', name: 'Bahan Masak' },
    { id: 'monster', name: 'Bagian Monster' },
    { id: 'ore', name: 'Mineral & Permata' },
    { id: 'bug', name: 'Serangga & Hewan' },
    { id: 'other', name: 'Lainnya' },
    { id: 'arrow', name: 'Panah' }
  ];

  function foodCatOf(it) {
    return /^Item_Cook_C_/.test(it.id) ? 'drug' : 'dish';
  }
  var FOOD_CATS = [
    { id: 'dish', name: 'Masakan' },
    { id: 'drug', name: 'Obat' }
  ];

  function itemPool() {
    if (!save) return [];
    return save.items.filter(function (it) { return it.cat === 'materials' || it.cat === 'ammo'; });
  }
  function foodPool() {
    if (!save) return [];
    return save.items.filter(function (it) { return it.cat === 'food'; });
  }
  function equipPool() {
    if (!save) return [];
    return save.items.filter(function (it) { return it.cat === state.equipCat; });
  }

  function catCount(pool, catFn, id) {
    return pool.filter(function (it) { return catFn(it) === id; }).length;
  }

  /* ================= 导航 / 外壳 ================= */
  var MODULES = [
    { id: 'info', no: '01', title: 'Info Save', sub: 'Waktu main / Rupee / Hati / Stamina / Korok', render: renderInfo },
    { id: 'items', no: '02', title: 'Bahan & Item', sub: 'Bahan masak / Bahan / Mineral / Serangga / Lainnya / Panah', render: renderItems },
    { id: 'food', no: '03', title: 'Masakan & Obat', sub: 'Masakan / Obat', render: renderFood },
    { id: 'equip', no: '04', title: 'Penguatan Perlengkapan', sub: 'Senjata / Busur / Perisai', render: renderEquip },
    { id: 'teleport', no: '05', title: 'Teleportasi Koordinat', sub: 'Eksperimental · berlaku setelah load save', render: renderTeleport }
  ];

  function navCount(id) {
    if (!save) return id === 'teleport' ? 'Eksp.' : '';
    if (id === 'info') return save.items.length + ' item';
    if (id === 'items') return itemPool().length + ' item';
    if (id === 'food') return foodPool().length + ' item';
    if (id === 'equip') return save.items.filter(function (it) { return it.cat === 'weapons' || it.cat === 'bows' || it.cat === 'shields'; }).length + ' item';
    if (id === 'teleport') return 'Eksp.';
    return '';
  }

  function renderNav() {
    var nav = $('moduleNav');
    nav.innerHTML = MODULES.map(function (m) {
      return '<button type="button" data-module="' + m.id + '" class="' + (state.module === m.id ? 'active' : '') + '">' +
        '<span class="mn-no">' + m.no + '</span>' +
        '<span class="mn-main"><span class="mn-title">' + esc(m.title) + '</span><span class="mn-sub">' + esc(m.sub) + '</span></span>' +
        '<span class="mn-count">' + esc(navCount(m.id)) + '</span>' +
        '</button>';
    }).join('');
    nav.querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        state.module = b.getAttribute('data-module');
        closeRail();
        renderNav();
        renderModule();
      };
    });
  }

  function renderSaveCard() {
    var el = $('saveCard');
    if (!save) {
      el.innerHTML = '<div class="sc-empty">Save belum dimuat</div>';
      return;
    }
    var n = getDirty();
    var nonStandard = fileName !== 'game_data.sav';
    var sourceBadge = saveSource === 'xnavi'
      ? '<span class="badge xnavi">xnavi' + (saveSlot ? ' · Slot ' + esc(saveSlot) : '') + '</span>'
      : '';
    el.innerHTML = '<div class="sc-file" title="' + esc(savePath || fileName) + '">' + esc(fileName) + '</div>' +
      '<div class="sc-meta">v' + esc(save.version) + ' · ' + esc(save.platform) + (fileSize ? ' · ' + formatBytes(fileSize) : '') + '</div>' +
      '<div class="sc-chips"><span class="badge dim">' + save.items.length + ' item</span>' +
      '<span class="badge ' + (n ? '' : 'ok') + '">' + (n ? n + ' perubahan' : 'Belum diubah') + '</span>' +
      sourceBadge +
      (nonStandard ? '<span class="badge warn">Nama file non-standar</span>' : '') + '</div>';
  }

  function updateDirty() {
    var n = getDirty();
    var line = $('dirtyLine');
    if (!save) {
      line.textContent = 'Save belum dimuat';
      line.classList.remove('dirty');
    } else {
      line.textContent = n ? (n + ' perubahan menunggu ekspor') : 'Tidak ada perubahan';
      line.classList.toggle('dirty', n > 0);
    }
    $('btnDownload').disabled = !save || n === 0;
    $('btnMobileDownload').disabled = !save || n === 0;
    $('btnReset').disabled = !save || n === 0;
    $('btnBackup').disabled = !save;
    var hb = $('headDirty');
    if (hb) {
      hb.textContent = n ? n + ' perubahan' : 'Belum diubah';
      hb.className = 'badge ' + (n ? '' : 'ok');
    }
    var ds = $('dirtyState');
    if (ds) ds.textContent = n ? n + ' menunggu ekspor' : 'Tidak ada perubahan';
    renderSaveCard();
    refreshChangePanel();
  }

  function renderLoadBanner() {
    var banner = $('loadBanner');
    if (!banner) return;
    banner.classList.toggle('loaded', !!save);
    var fn = $('lbFileName'), st = $('lbState'), sub = $('lbSub');
    if (!save) {
      if (fn) fn.textContent = 'game_data.sav';
      if (st) { st.textContent = '· Belum dimuat'; st.className = 'lb-badge'; }
      if (sub) sub.textContent = 'Seret game_data.sav ke halaman ini, atau klik tombol di kanan untuk memilih file · Mendukung v1.0–v1.9 · Wii U / Switch';
      return;
    }
    if (fn) fn.textContent = fileName;
    if (st) {
      st.textContent = '· Siap' + (saveSource === 'xnavi' && saveSlot ? ' (Slot ' + saveSlot + ')' : '');
      st.className = 'lb-badge ok';
    }
    if (sub) {
      sub.textContent = 'v' + save.version + ' · ' + save.platform +
        (fileSize ? ' · ' + formatBytes(fileSize) : '') +
        ' · ' + save.items.length + ' item (bisa seret atau pilih save baru kapan saja)';
    }
  }

  function renderModule(keepScroll) {
    var view = $('moduleView');
    if (!view) return;
    view.classList.remove('hidden');
    if (!save) {
      var slot = $('changeSlot');
      if (slot) slot.innerHTML = '';
    }
    var m = MODULES.filter(function (x) { return x.id === state.module; })[0] || MODULES[0];
    var keep = keepScroll ? $('main').scrollTop : 0;
    m.render();
    $('main').scrollTop = keep;
  }

  function renderAll() {
    renderNav();
    renderSaveCard();
    renderLoadBanner();
    renderModule();
    updateDirty();
  }

  function openRail() {
    $('rail').classList.add('open');
    $('railScrim').classList.add('show');
  }
  function closeRail() {
    $('rail').classList.remove('open');
    $('railScrim').classList.remove('show');
  }

  /* ================= 01 存档信息（概览 + 基础数值修改） ================= */
  function renderInfo() {
    if (!save) {
      var emptyBadges = '<span class="badge dim">Save belum dimuat</span>';
      var emptyStamina = '<option value="" selected>Pilih setelah save dimuat</option>' +
        BotWSave.staminaPresets().map(function (p) {
          return '<option value="' + p.bits + '">' + esc(p.label) + '</option>';
        }).join('');
      $('moduleView').innerHTML =
        moduleHead('01', 'Info Save', 'Ringkasan baca-saja + ubah nilai dasar; hanya mengubah batas dan jumlah yang dimiliki, tidak menyentuh quest, shrine, atau flag event.', emptyBadges) +
        '<div class="panel-card">' +
        '<div class="card-head"><h3>Nilai Dasar</h3><span class="card-sub">Bisa diedit setelah save dimuat</span></div>' +
        '<div class="info-grid">' +
        '<div class="stat-tile"><div class="st-label">Waktu Bermain</div><div class="st-value">—</div></div>' +
        '<div class="tile-field"><div class="tf-k"><label for="inpRupees">Rupee</label></div>' +
        '<input id="inpRupees" type="number" placeholder="—" disabled>' +
        '<div class="tf-h">0–999999</div></div>' +
        '<div class="tile-field"><div class="tf-k"><label for="inpHearts">Batas Hati</label></div>' +
        '<input id="inpHearts" type="number" placeholder="—" disabled>' +
        '<div class="tf-h">1–30 hati; di dalam game otomatis terisi penuh sesuai batas</div></div>' +
        '<div class="tile-field"><div class="tf-k"><label for="inpStamina">Batas Stamina</label></div>' +
        '<select id="inpStamina" disabled>' + emptyStamina + '</select>' +
        '<div class="tf-h">Roda stamina, kelipatan 1/5 roda</div></div>' +
        '<div class="tile-field"><div class="tf-k"><label for="inpKorok">Korok Seed</label></div>' +
        '<input id="inpKorok" type="number" placeholder="—" disabled>' +
        '<div class="tf-h">Jumlah di tas · 0–900</div></div>' +
        '</div>' +
        '<p class="note"><b>Korok Seed</b>mengubah jumlah yang ada di tas, bukan progres koleksi; tidak akan melengkapi Korok yang belum ditemukan.</p>' +
        '</div>' +
        '<div class="panel-card">' +
        '<div class="card-head"><h3>File Save</h3><span class="card-sub">Pastikan ini slot save yang sedang dipakai</span></div>' +
        '<div class="file-card" style="margin-top:0;padding-top:0;border-top:none">' +
        '<div class="file-row"><span class="k">File Save</span><span class="v">Belum dimuat</span></div>' +
        '<div class="file-row"><span class="k">Versi / Platform</span><span class="v">—</span></div>' +
        '<div class="file-row"><span class="k">Item di Tas</span><span class="v">—</span></div>' +
        '<div class="file-row"><span class="k">Peta Saat Ini</span><span class="v">—</span></div>' +
        '</div>' +
        '<p class="note">Pada Eden / Yuzu, <b>0–7</b> adalah slot save yang berbeda; setelah dimuat, lihat "Waktu Bermain" di atas — slot yang sama dengan layar load di dalam game adalah save yang aktif. Salah slot tidak akan berpengaruh.</p>' +
        '<p class="note">Setelah selesai → tombol "Unduh Save Modifikasi" di kiri bawah; setelah diunduh: <b>tutup emulator sepenuhnya</b> → timpa game_data.sav di slot yang sesuai → jalankan dan load. Mengganti saat emulator berjalan akan tertimpa oleh save saat keluar.</p>' +
        '</div>' +
        convertCardHtml();
      return;
    }

    var pos = save.getPosition();
    var dirty = getDirty();
    var korokItem = save.getKorokItem();
    var bits = save.getStaminaBits();
    var badges = '<span class="badge dim">v' + esc(save.version) + ' · ' + esc(save.platform) + '</span>' +
      '<span id="headDirty" class="badge ' + (dirty ? '' : 'ok') + '">' + (dirty ? dirty + ' perubahan' : 'Belum diubah') + '</span>';
    var nameWarn = fileName !== 'game_data.sav'
      ? '<div class="warn-box">File yang dimuat saat ini: <b>' + esc(fileName) + '</b>, bukan <b>game_data.sav</b> standar. Salinan uji / backup yang diubah tidak akan masuk ke game; pastikan yang dimuat adalah save yang benar-benar dibaca emulator.</div>'
      : '';

    var staminaOpts = BotWSave.staminaPresets().map(function (p) {
      return '<option value="' + p.bits + '"' + (p.bits === bits ? ' selected' : '') + '>' + esc(p.label) + '</option>';
    }).join('');
    if (!BotWSave.staminaPresets().some(function (p) { return p.bits === bits; })) {
      staminaOpts = '<option value="' + bits + '" selected>Nilai saat ini (kustom)</option>' + staminaOpts;
    }

    var korokTile;
    if (korokItem) {
      korokTile = '<div class="tile-field"><div class="tf-k"><label for="inpKorok">Korok Seed</label></div>' +
        '<input id="inpKorok" type="number" min="0" max="900" value="' + korokItem.qty + '">' +
        '<div class="tf-h">Jumlah di tas · 0–900</div></div>';
    } else {
      korokTile = '<div class="tile-field"><div class="tf-k">Korok Seed</div>' +
        '<div class="tf-h">Tidak ada di tas (mungkin sudah diserahkan semua ke Hestu)</div>' +
        '<button id="btnAddKorok" class="btn ghost mini" type="button" style="margin-top:6px">Tambah 1</button></div>';
    }

    $('moduleView').innerHTML =
      moduleHead('01', 'Info Save', 'Ringkasan baca-saja + ubah nilai dasar; hanya mengubah batas dan jumlah yang dimiliki, tidak menyentuh quest, shrine, atau flag event.', badges) +
      nameWarn +
      '<div class="panel-card">' +
      '<div class="card-head"><h3>Nilai Dasar</h3><span class="card-sub">Perubahan otomatis masuk ke "Rincian Perubahan" di atas</span></div>' +
      '<div class="info-grid">' +
      '<div class="stat-tile"><div class="st-label">Waktu Bermain</div>' +
      '<div class="st-value">' + esc(BotWSave.formatPlaytime(save.getPlaytime())) + '</div></div>' +
      '<div class="tile-field"><div class="tf-k"><label for="inpRupees">Rupee</label></div>' +
      '<input id="inpRupees" type="number" min="0" max="999999" value="' + save.getRupees() + '">' +
      '<div class="tf-h">0–999999</div></div>' +
      '<div class="tile-field"><div class="tf-k"><label for="inpHearts">Batas Hati</label></div>' +
      '<input id="inpHearts" type="number" min="1" max="30" value="' + save.getHearts() + '">' +
      '<div class="tf-h">1–30 hati; di dalam game otomatis terisi penuh sesuai batas</div></div>' +
      '<div class="tile-field"><div class="tf-k"><label for="inpStamina">Batas Stamina</label></div>' +
      '<select id="inpStamina">' + staminaOpts + '</select>' +
      '<div class="tf-h">Roda stamina, kelipatan 1/5 roda</div></div>' +
      korokTile +
      '</div>' +
      '<p class="note"><b>Korok Seed</b>mengubah jumlah yang ada di tas, bukan progres koleksi; tidak akan melengkapi Korok yang belum ditemukan.</p>' +
      '</div>' +
      '<div class="panel-card">' +
      '<div class="card-head"><h3>File Save</h3><span class="card-sub">Pastikan ini slot save yang sedang dipakai</span></div>' +
      '<div class="info-chips">' +
      '<span class="badge dim">Senjata ' + save.items.filter(function (x) { return x.cat === 'weapons'; }).length + '</span>' +
      '<span class="badge dim">Busur ' + save.items.filter(function (x) { return x.cat === 'bows'; }).length + '</span>' +
      '<span class="badge dim">Perisai ' + save.items.filter(function (x) { return x.cat === 'shields'; }).length + '</span>' +
      '<span class="badge dim">Bahan ' + save.items.filter(function (x) { return x.cat === 'materials'; }).length + '</span>' +
      '<span class="badge dim">Masakan ' + save.items.filter(function (x) { return x.cat === 'food'; }).length + '</span>' +
      '<span class="badge dim">Panah ' + save.items.filter(function (x) { return x.cat === 'ammo'; }).length + '</span>' +
      '</div>' +
      '<div class="file-card">' +
      '<div class="file-row"><span class="k">File Save</span><span class="v">' + esc(fileName) + '</span></div>' +
      '<div class="file-row"><span class="k">Sumber</span><span class="v">' + (saveSource === 'xnavi' ? 'xnavi (save terbaru)' + (saveSlot ? ' · Slot ' + esc(saveSlot) : '') : 'Pilih manual') + '</span></div>' +
      (savePath ? '<div class="file-row"><span class="k">Path</span><span class="v" title="' + esc(savePath) + '">' + esc(savePath) + '</span></div>' : '') +
      '<div class="file-row"><span class="k">Versi / Platform</span><span class="v">v' + esc(save.version) + ' · ' + esc(save.platform) + '</span></div>' +
      '<div class="file-row"><span class="k">Ukuran / Waktu</span><span class="v">' + (fileSize ? formatBytes(fileSize) : '—') + ' · ' + (saveSource === 'xnavi' ? 'Dibaca ' + formatTime(loadedAt) : formatTime(fileModified)) + '</span></div>' +
      '<div class="file-row"><span class="k">Item di Tas</span><span class="v">' + save.items.length + ' item</span></div>' +
      '<div class="file-row"><span class="k">Peta Saat Ini</span><span class="v">' + esc(save.getMapType() || '—') + (pos && save.getMapType() === 'MainField' ? ' · ' + esc(BotWSave.guessMapGrid(pos.x, pos.z)) : '') + '</span></div>' +
      '<div class="file-row"><span class="k">Status Perubahan</span><span class="v" id="dirtyState">' + (dirty ? dirty + ' menunggu ekspor' : 'Tidak ada perubahan') + '</span></div>' +
      '</div>' +
      '<p class="note">Pada Eden / Yuzu, <b>0–7</b> adalah slot save yang berbeda; setelah dimuat, lihat "Waktu Bermain" di atas — slot yang sama dengan layar load di dalam game adalah save yang aktif. Salah slot tidak akan berpengaruh.</p>' +
      '<p class="note">Setelah selesai → tombol "Unduh Save Modifikasi" di kiri bawah; setelah diunduh: <b>tutup emulator sepenuhnya</b> → timpa game_data.sav di slot yang sesuai → jalankan dan load. Mengganti saat emulator berjalan akan tertimpa oleh save saat keluar.</p>' +
      '</div>' +
      convertCardHtml();

    function bindNum(id, setter, getter) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', function () {
        if (el.value === '') return;
        setter(el.value);
        updateDirty();
      });
      el.addEventListener('blur', function () { el.value = getter(); });
    }
    bindNum('inpRupees', function (v) { save.setRupees(v); }, function () { return save.getRupees(); });
    bindNum('inpHearts', function (v) { save.setHearts(v); }, function () { return save.getHearts(); });
    bindNum('inpKorok', function (v) { save.setKorokHold(v); }, function () { return save.getKorokHold(); });
    $('inpStamina').addEventListener('change', function () {
      save.setStaminaBits(Number(this.value));
      updateDirty();
    });
    var addBtn = $('btnAddKorok');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        if (!window.confirm('Tidak ada Korok Seed di tas. Tambahkan 1 ke slot kosong?\nIni satu-satunya pengecualian untuk "menambah item"; item lain tetap tidak bisa ditambahkan.')) return;
        var item = save.ensureKorokItem();
        if (!item) { toast('Tidak ada slot kosong, tidak bisa menambah Korok Seed', true); return; }
        renderAll();
        toast('1 Korok Seed ditambahkan, jumlah bisa disesuaikan lagi');
      });
    }
    var convBtn = $('btnConvert');
    if (convBtn) convBtn.addEventListener('click', doConvert);
    var convSel = $('selConvert');
    if (convSel) convSel.addEventListener('change', updateConvertHint);
  }

  /* ================= 01b 存档转换（Switch ↔ Wii U） ================= */
  var CONVERT_FORMATS = [
    { key: 'wiiu15', label: 'Wii U · v1.5.0 (Cemu)', platform: 'Wii U', version: '1.5' },
    { key: 'switch16', label: 'Switch · v1.6.0', platform: 'Switch', version: '1.6' },
    { key: 'switch19', label: 'Switch · v1.9.0 (terbaru)', platform: 'Switch', version: '1.9' }
  ];

  function versionNum(v) {
    var m = /^(\d+)\.(\d+)/.exec(v || '');
    return m ? Number(m[1]) * 100 + Number(m[2]) : null;
  }

  function convertOptions() {
    var opts = CONVERT_FORMATS.filter(function (o) {
      return !(o.platform === save.platform && o.version === save.version);
    });

    var isSwitch = save.platform === 'Switch';
    var keepPlatform = isSwitch ? 'Wii U' : 'Switch';
    var keepValid = (keepPlatform === 'Switch') || (versionNum(save.version) !== null && versionNum(save.version) <= 105);
    var dup = opts.some(function (o) { return o.platform === keepPlatform && o.version === save.version; });
    if (!dup && keepValid) {
      opts.push({
        key: 'keep',
        label: 'Pertahankan v' + save.version + ' (hanya ganti endianness → ' + keepPlatform + ')',
        platform: keepPlatform, version: 'keep'
      });
    }
    return opts;
  }

  function convertHintFor(opt) {
    if (!opt) return '';
    var plat = opt.platform === 'Wii U' ? 'Cemu' : 'Eden / Ryujinx';
    if (opt.version === 'keep') {
      return 'Pertahankan <b>v' + esc(save.version) + '</b>, hanya mengganti endianness menjadi milik ' + plat + '; ' +
        'Versi game di sisi target harus tidak lebih rendah; game akan meng-upgrade sendiri saat load.';
    }
    var d = window.SaveConvert ? SaveConvert.deltaInfo(save.version, opt.version) : null;
    var parts = ['Konversi ke <b>' + esc(plat) + ' · v' + esc(opt.version) + '</b>, semua progres dan item dipertahankan'];
    if (d && d.dropped.length) {
      parts.push('Membuang ' + d.dropped.length + ' flag versi baru (' + d.dropped.map(function (x) { return esc(x.name); }).join(', ') + ')');
    }
    if (d && d.added.length) {
      parts.push('Menambahkan ' + d.added.length + ' flag (nilai 0)');
    }
    return parts.join('; ') + '. ';
  }

  function updateConvertHint() {
    var hint = $('convertHint');
    var sel = $('selConvert');
    if (!hint || !sel) return;
    var opts = convertOptions();
    hint.innerHTML = convertHintFor(opts[Number(sel.value)]);
  }

  function convertCardHtml() {
    if (!window.SaveConvert) return '';
    var head = '<div class="card-head"><h3>Konversi Save</h3><span class="card-sub">Switch ↔ Wii U · <b>Uji coba</b></span></div>';
    var beta = '<div class="warn-box"><b>Fitur uji coba</b>: backup slot target sebelum konversi; setelah konversi, cek progres, item, dan perlengkapan di game sebelum lanjut bermain.</div>';
    if (!save) {
      return '<div class="panel-card">' + head + beta +
        '<p class="note">Versi dan platform dikenali otomatis setelah save dimuat; mendukung konversi dua arah <b>Wii U v1.5.0 / Switch v1.6.0 / Switch v1.9.0</b> (1.0–1.4 hanya bisa ganti endianness ke Switch).</p>' +
        '</div>';
    }
    var opts = convertOptions();
    if (!opts.length) {
      return '<div class="panel-card">' + head + beta +
        '<p class="note">Save saat ini <b>v' + esc(save.version) + ' · ' + esc(save.platform) + '</b> belum ada di tabel versi yang didukung: ' +
        'Alat ini saat ini mendukung konversi dua arah <b>v1.5 / v1.6 / v1.9</b> (1.8.x belum ada sampel).</p>' +
        '<p class="note">Opsi: ① simpan sekali di game v1.5 / v1.6 / v1.9 lalu konversi; ② kirim save ini kepada pembuat alat agar tabel versi dilengkapi.</p>' +
        '</div>';
    }
    return '<div class="panel-card">' + head + beta +
      '<div class="convert-row">' +
      '<div class="convert-src">Saat ini <b>v' + esc(save.version) + ' · ' + esc(save.platform) + '</b></div>' +
      '<div class="convert-pick">' +
      '<label for="selConvert">Format Ekspor</label>' +
      '<select id="selConvert">' + opts.map(function (o, i) {
        return '<option value="' + i + '">' + esc(o.label) + '</option>';
      }).join('') + '</select>' +
      '<button id="btnConvert" class="btn gold" type="button">Ekspor</button>' +
      '</div></div>' +
      '<p class="note" id="convertHint">' + convertHintFor(opts[0]) + '</p>' +
      '<p class="note">Wii U resmi maksimal <b>v1.5.0</b>; Switch terbaru <b>v1.9.0</b> (2026-02, era Switch 2 Edition) — ' +
      'Saat ini mendukung konversi v1.5 / v1.6 / v1.9. Termasuk perubahan yang kamu buat di halaman ini; file asli tidak diubah dan tidak diunggah; setelah diunduh, <b>tutup emulator sepenuhnya</b> lalu timpa slot target.</p>' +
      '</div>';
  }

  function doConvert() {
    if (!window.SaveConvert) return;
    var opts = convertOptions();
    var sel = $('selConvert');
    var opt = opts[sel ? Number(sel.value) : 0];
    if (!opt) return;
    var res;
    try {
      res = SaveConvert.convert(new Uint8Array(save.getArrayBuffer()), { platform: opt.platform, version: opt.version });
    } catch (e) {
      toast('Konversi gagal: ' + (e && e.message ? e.message : e), true, 6500);
      return;
    }
    var info = res.info;
    var lines = [
      'Sumber: v' + info.srcVersion + ' (' + info.srcPlatform + ')',
      'Target: v' + info.targetVersion + ' (' + info.targetPlatform + ')',
      'Entri: ' + info.count + ' · ' + formatBytes(info.size)
    ];
    if (info.dropped.length) {
      lines.push('Dibuang: ' + info.dropped.map(function (x) { return x.name; }).join(', '));
    }
    if (info.added.length) {
      lines.push('Ditambahkan: ' + info.added.map(function (x) { return x.name; }).join(', ') + ' (nilai 0)');
    }
    if (info.keepVersion) lines.push('Versi sumber dipertahankan, hanya ganti endianness');
    lines.push('Termasuk perubahan yang sedang diedit');
    lines.push('Nama file: ' + info.fileName);
    if (!window.confirm(lines.join('\n') + '\n\nLanjutkan unduh?')) return;
    downloadBytes(res.bytes, info.fileName);
    toast('Dibuat ' + info.fileName + ' — timpa slot target lalu load agar berlaku', false, 5200);
  }

  /* ================= 02 材料和道具 ================= */
  function currentItemShown() {
    var pool = itemPool();
    if (state.itemSearch) {
      var q = state.itemSearch.toLowerCase();
      return pool.filter(function (it) {
        return (save.nameOf(it.id) || '').toLowerCase().indexOf(q) >= 0 || it.id.toLowerCase().indexOf(q) >= 0;
      });
    }
    return pool.filter(function (it) { return itemCatOf(it) === state.itemCat; });
  }

  function updateItemResults() {
    var shown = currentItemShown();
    $('itemGrid').innerHTML = itemTilesHtml(shown, 'material');
    $('itemCount').textContent = shown.length + ' item';
    bindQtyInputs();
  }

  function renderItems() {
    var pool = itemPool();
    var counts = {};
    ITEM_CATS.forEach(function (c) { counts[c.id] = catCount(pool, itemCatOf, c.id); });

    var tabs = '<div class="tabs">' + ITEM_CATS.map(function (c) {
      // 搜索时是跨全部类别搜，不能还亮着某个分类，否则会误导
      return '<button type="button" class="tab ' + (state.itemCat === c.id && !state.itemSearch ? 'active' : '') + '" data-cat="' + c.id + '">' +
        esc(c.name) + '<span class="tab-count">' + counts[c.id] + '</span></button>';
    }).join('') + '</div>';

    var shown = currentItemShown();
    var gridHtml = save
      ? itemTilesHtml(shown, 'material')
      : '<div class="empty-mini">Item yang ada di tas akan tampil setelah save dimuat (klik di atas atau sidebar kiri untuk memilih save, atau langsung seret game_data.sav ke sini).</div>';

    $('moduleView').innerHTML =
      moduleHead('02', 'Bahan & Item', 'Enam kelompok; hanya menampilkan item yang ada di tas, jumlah 0–999.',
        '<span class="badge dim">' + (save ? pool.length + ' item' : 'Belum dimuat') + '</span>') +
      '<div class="panel-card">' + tabs +
      '<div class="toolbar-row"><div class="search">' +
      '<input id="itemSearch" type="text" placeholder="Cari bahan masak / bahan / panah…" value="' + esc(state.itemSearch) + '"' + (!save ? ' disabled' : '') + '>' +
      (state.itemSearch ? '<button type="button" class="search-clear" id="itemClear" aria-label="Hapus pencarian">×</button>' : '') +
      '</div>' +
      (state.itemSearch ? '<span class="badge">Semua kategori</span>' : '') +
      '<span class="badge dim" id="itemCount">' + (save ? shown.length + ' item' : '—') + '</span></div>' +
      '<div id="itemGrid">' + gridHtml + '</div>' +
      '<p class="note">Jumlah langsung menulis tumpukan di tas; tombol "+10 / +100 / Maks" di kotak adalah langkah cepat, kalau salah bisa diurungkan satuan di Rincian Perubahan di atas.</p>' +
      '</div>';

    $('moduleView').querySelectorAll('.tab').forEach(function (b) {
      b.onclick = function () {
        state.itemCat = b.getAttribute('data-cat');
        state.itemSearch = '';
        renderItems();
      };
    });
    $('itemSearch').addEventListener('input', function () {
      var was = !!state.itemSearch;
      state.itemSearch = this.value;
      // 首次输入 / 清空回到分类浏览：tab 高亮和清空按钮要跟着变，重绘一次并还原光标
      if (!!state.itemSearch !== was) {
        var caret = this.selectionStart;
        renderItems();
        var el = $('itemSearch');
        if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (e) { /* ignore */ } }
        return;
      }
      updateItemResults();
    });
    var clearItem = $('itemClear');
    if (clearItem) {
      clearItem.onclick = function () {
        state.itemSearch = '';
        renderItems();
        var el = $('itemSearch');
        if (el) el.focus();
      };
    }
    bindQtyInputs();
  }

  // 与载入时原始档对比，标出改过的格子
  function isItemChanged(it) {
    var o = origIndex[it.gi];
    return o ? o.qty !== it.qty : true;
  }

  function itemTilesHtml(items, kind) {
    if (!items.length) return '<div class="empty-mini">Tidak ada item di tas pada kategori ini.</div>';
    var nameCounts = {};
    items.forEach(function (it) {
      var n = save.nameOf(it.id);
      nameCounts[n] = (nameCounts[n] || 0) + 1;
    });
    return '<div class="item-grid">' + items.map(function (it) {
      var name = save.nameOf(it.id);
      // 副标题只用来区分同名物品（#槽号），类别已由上方 tab 表达，不再重复
      var sub = nameCounts[name] > 1 ? '#' + it.gi : '';
      return '<div class="itile' + (isItemChanged(it) ? ' changed' : '') + '" data-gi="' + it.gi + '" title="' + esc(name + ' · ' + it.id) + '">' +
        '<div class="itile-top">' + iconHtml(it.id, 32, 'item-icon') +
        '<div style="min-width:0"><div class="itile-name">' + esc(name) + '</div>' +
        (sub ? '<div class="itile-sub">' + esc(sub) + '</div>' : '') +
        '</div></div>' +
        '<div class="itile-step">' +
        '<button type="button" class="step-btn js-step" data-step="-1" aria-label="' + esc(name) + ' jumlah kurang 1">−</button>' +
        '<input class="js-qty" type="number" inputmode="numeric" min="0" max="999" value="' + it.qty + '" aria-label="' + esc(name) + ' jumlah">' +
        '<button type="button" class="step-btn js-step" data-step="1" aria-label="' + esc(name) + ' jumlah tambah 1">+</button>' +
        '</div>' +
        '<div class="itile-quick">' +
        '<button type="button" class="q-btn js-step" data-step="10" aria-label="' + esc(name) + ' tambah 10">+10</button>' +
        '<button type="button" class="q-btn js-step" data-step="100" aria-label="' + esc(name) + ' tambah 100">+100</button>' +
        '<button type="button" class="q-btn js-step" data-step="999" aria-label="' + esc(name) + ' set 999">Maks</button>' +
        '</div></div>';
    }).join('') + '</div>';
  }

  function bindQtyInputs() {
    $('moduleView').querySelectorAll('.itile').forEach(function (tile) {
      var gi = Number(tile.getAttribute('data-gi'));
      var it = save.items.filter(function (x) { return x.gi === gi; })[0];
      if (!it) return;
      var inp = tile.querySelector('.js-qty');
      function commit(v) {
        v = clamp(v, 0, 999);
        save.setQuantity(gi, v);
        it.qty = v;
        tile.classList.toggle('changed', isItemChanged(it));
        updateDirty();
        return v;
      }
      if (inp) {
        inp.addEventListener('input', function () {
          if (inp.value === '') return;
          commit(inp.value);
        });
        inp.addEventListener('blur', function () { inp.value = it.qty; });
      }
      tile.querySelectorAll('.js-step').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var step = Number(btn.getAttribute('data-step')) || 1;
          var v = commit(it.qty + step);
          if (inp) inp.value = v;
        });
      });
    });
  }

  /* ================= 03 料理和药物 ================= */
  function currentFoodShown() {
    var pool = foodPool();
    if (state.foodSearch) {
      var q = state.foodSearch.toLowerCase();
      return pool.filter(function (it) {
        return (save.nameOf(it.id) || '').toLowerCase().indexOf(q) >= 0 || it.id.toLowerCase().indexOf(q) >= 0;
      });
    }
    return pool.filter(function (it) { return foodCatOf(it) === state.foodCat; });
  }

  function updateFoodResults() {
    var shown = currentFoodShown();
    $('itemGrid').innerHTML = itemTilesHtml(shown, 'food');
    $('itemCount').textContent = shown.length + ' item';
    bindQtyInputs();
  }

  function renderFood() {
    var pool = foodPool();
    var counts = {};
    FOOD_CATS.forEach(function (c) { counts[c.id] = catCount(pool, foodCatOf, c.id); });
    var tabs = '<div class="tabs">' + FOOD_CATS.map(function (c) {
      return '<button type="button" class="tab ' + (state.foodCat === c.id && !state.foodSearch ? 'active' : '') + '" data-cat="' + c.id + '">' +
        esc(c.name) + '<span class="tab-count">' + counts[c.id] + '</span></button>';
    }).join('') + '</div>';

    var shown = currentFoodShown();
    var gridHtml = save
      ? itemTilesHtml(shown, 'food')
      : '<div class="empty-mini">Masakan dan obat yang ada di tas akan tampil setelah save dimuat.</div>';

    $('moduleView').innerHTML =
      moduleHead('03', 'Masakan & Obat', 'Hanya mengubah jumlah; tidak mengubah resep, efek, atau ikon.',
        '<span class="badge dim">' + (save ? pool.length + ' item' : 'Belum dimuat') + '</span>') +
      '<div class="panel-card">' + tabs +
      '<div class="toolbar-row"><div class="search">' +
      '<input id="foodSearch" type="text" placeholder="Cari masakan / obat…" value="' + esc(state.foodSearch) + '"' + (!save ? ' disabled' : '') + '>' +
      (state.foodSearch ? '<button type="button" class="search-clear" id="foodClear" aria-label="Hapus pencarian">×</button>' : '') +
      '</div>' +
      (state.foodSearch ? '<span class="badge">Semua kategori</span>' : '') +
      '<span class="badge dim" id="itemCount">' + (save ? shown.length + ' item' : '—') + '</span></div>' +
      '<div id="itemGrid">' + gridHtml + '</div>' +
      '<p class="note">Obat: Fairy Tonic, Elixir (Item_Cook_C_16 / C_17 / _Mod*); sisanya (panggang, es, rebus, masakan) masuk Masakan.</p>' +
      '</div>';

    $('moduleView').querySelectorAll('.tab').forEach(function (b) {
      b.onclick = function () {
        state.foodCat = b.getAttribute('data-cat');
        state.foodSearch = '';
        renderFood();
      };
    });
    $('foodSearch').addEventListener('input', function () {
      var was = !!state.foodSearch;
      state.foodSearch = this.value;
      if (!!state.foodSearch !== was) {
        var caret = this.selectionStart;
        renderFood();
        var el = $('foodSearch');
        if (el) { el.focus(); try { el.setSelectionRange(caret, caret); } catch (e) { /* ignore */ } }
        return;
      }
      updateFoodResults();
    });
    var clearFood = $('foodClear');
    if (clearFood) {
      clearFood.onclick = function () {
        state.foodSearch = '';
        renderFood();
        var el = $('foodSearch');
        if (el) el.focus();
      };
    }
    bindQtyInputs();
  }

  /* ================= 04 装备强化 ================= */
  function modSelectHtml(it) {
    var opts = BotWSave.modifierOptions(it.cat);
    var normal = [], star = [];
    opts.forEach(function (m) {
      if (m.value === 0) normal.unshift(m);
      else if ((m.value & 0x80000000) !== 0) star.push(m);
      else normal.push(m);
    });
    function option(m) {
      return '<option value="' + m.value + '"' + (m.value === it.flags ? ' selected' : '') + '>' + esc(m.name) + '</option>';
    }
    var html = '<select class="ec-mod-select" aria-label="Atribut tambahan">';
    if (normal.length) html += '<optgroup label="Biasa">' + normal.map(option).join('') + '</optgroup>';
    if (star.length) html += '<optgroup label="★ Diperkuat">' + star.map(option).join('') + '</optgroup>';
    var known = opts.some(function (m) { return m.value === it.flags; });
    if (!known) html += '<optgroup label="Saat ini"><option value="' + it.flags + '" selected>' + esc(BotWSave.modifierInfo(it.flags).name) + '</option></optgroup>';
    html += '</select>';
    return html;
  }

  function isEquipTouched(it) {
    var o = origIndex[it.gi];
    return !o || o.qty !== it.qty || o.flags !== it.flags || o.flagsV !== it.flagsV;
  }

  function renderEquip() {
    var tabs = ['weapons', 'bows', 'shields'].map(function (cat) {
      var label = cat === 'weapons' ? 'Senjata' : cat === 'bows' ? 'Busur' : 'Perisai';
      var count = save ? save.items.filter(function (it) { return it.cat === cat; }).length : 0;
      return '<button type="button" class="tab ' + (state.equipCat === cat ? 'active' : '') + '" data-cat="' + cat + '">' +
        label + '<span class="tab-count">' + count + '</span></button>';
    }).join('');
    var items = equipPool();

    var cards = !save
      ? '<div class="empty-mini">Perlengkapan yang ada di tas akan tampil setelah save dimuat.</div>'
      : (items.length ? items.map(function (it) {
      var info = BotWSave.modifierInfo(it.flags);
      var mode = BotWSave.modifierValueMode(it.flags);
      var pct = BotWSave.durabilityToPercent(it.qty);
      var valueDisabled = mode === 'none' ? ' disabled' : '';
      var valueMax = mode === 'bonus' ? 999 : 4294967295;
      var valueHint = mode === 'none' ? 'Atribut ini tidak butuh nilai' : mode === 'advanced' ? 'Nilai lanjutan (pengali di dalam game)' : 'Bonus serangan / ketahanan / pertahanan';
      var modBadge = it.flags === 0 ? '<span class="badge dim">Tanpa atribut</span>' : '<span class="badge ec-mod">' + esc(info.name) + '</span>';
      return '<article class="equip-card' + (isEquipTouched(it) ? ' changed' : '') + '" data-gi="' + it.gi + '">' +
        '<div class="ec-head">' + iconHtml(it.id, 44, 'ec-icon') +
        '<div class="ec-title"><div class="ec-name">' + esc(save.nameOf(it.id)) + '</div>' +
        '<div class="ec-sub">' + esc(typeLabel(it.id)) + ' · Lokal #' + (it.local + 1) + '</div></div>' +
        modBadge + '</div>' +
        '<div class="ec-controls">' +
        '<div class="ec-row"><span class="ec-label">Atribut Tambahan</span>' + modSelectHtml(it) + '</div>' +
        '<div class="ec-row"><span class="ec-label">Nilai</span><input class="ec-mod-value" type="number" min="0" max="' + valueMax + '" value="' + it.flagsV + '"' + valueDisabled + '></div>' +
        '<div class="value-hint">' + esc(valueHint) + '</div>' +
        '<div class="ec-row"><span class="ec-label">Ketahanan</span><div class="dur-wrap">' +
        '<input class="ec-dur-range" type="range" min="0" max="100" value="' + pct + '" aria-label="persentase ketahanan">' +
        '<input class="ec-dur-num" type="number" min="0" max="100" value="' + pct + '" aria-label="nilai persentase ketahanan">' +
        '<span class="unit">%</span><button class="mini-btn ec-full" type="button">Maks</button>' +
        '</div></div>' +
        '</div></article>';
    }).join('') : '<div class="empty-mini">Tidak ada perlengkapan jenis ini di tas.</div>');

    $('moduleView').innerHTML =
      moduleHead('04', 'Penguatan Perlengkapan', 'Hanya menampilkan perlengkapan di tas; atribut dibaca/ditulis berdasarkan nomor urut lokal per kategori, sehingga busur/perisai tidak lagi bergeser.',
        '<span class="badge dim">' + (save ? items.length + ' item' : 'Belum dimuat') + '</span>') +
      '<div class="panel-card">' +
      '<div class="card-head" style="margin-bottom:8px"><div class="tabs" style="margin:0">' + tabs + '</div>' +
      '<div class="head-right"><button type="button" id="btnAllFullDur" class="btn ghost mini"' + (!save ? ' disabled' : '') + ' title="Set ketahanan semua perlengkapan kategori ini ke 100% (bisa diurungkan satuan di Rincian Perubahan)">Semua Ketahanan Penuh</button>' +
      '<div class="view-toggle"><button type="button" class="seg ' + (state.equipCols === 1 ? 'active' : '') + '" data-cols="1">1 Kolom</button>' +
      '<button type="button" class="seg ' + (state.equipCols === 2 ? 'active' : '') + '" data-cols="2">2 Kolom</button></div></div></div>' +
      '<div class="equip-grid cols-' + state.equipCols + '">' + cards + '</div>' +
      '<p class="note">Ketahanan 100% = nilai penuh di save 65500; Multishot, Critical Hit, dan Shield Surf tidak butuh nilai; nilai Long Throw / Quick Shot adalah pengali tersembunyi di game, kalau tidak yakin biarkan default.</p>' +
      '</div>';

    $('moduleView').querySelectorAll('.tab').forEach(function (b) {
      b.onclick = function () {
        state.equipCat = b.getAttribute('data-cat');
        renderEquip();
      };
    });
    $('moduleView').querySelectorAll('.seg').forEach(function (b) {
      b.onclick = function () {
        state.equipCols = Number(b.getAttribute('data-cols')) || 1;
        renderEquip();
      };
    });
    var allFull = $('btnAllFullDur');
    if (allFull) {
      allFull.onclick = function () {
        var pool = equipPool();
        var maxQty = BotWSave.percentToDurability(100);
        var n = 0;
        pool.forEach(function (it) {
          if (it.qty === maxQty) return;
          save.setQuantity(it.gi, maxQty);
          it.qty = maxQty;
          n++;
        });
        if (!n) { toast('Ketahanan semua perlengkapan kategori ini sudah 100%'); return; }
        renderEquip();
        updateDirty();
        toast('Ketahanan ' + n + ' perlengkapan diset ke 100%; bisa diurungkan satuan di Rincian Perubahan');
      };
    }
    bindEquipCards();
  }

  function bindEquipCards() {
    $('moduleView').querySelectorAll('.equip-card').forEach(function (card) {
      var gi = Number(card.getAttribute('data-gi'));
      var it = save.items.filter(function (x) { return x.gi === gi; })[0];
      if (!it) return;
      var select = card.querySelector('.ec-mod-select');
      var value = card.querySelector('.ec-mod-value');
      var range = card.querySelector('.ec-dur-range');
      var durNum = card.querySelector('.ec-dur-num');
      var full = card.querySelector('.ec-full');
      function syncCard() { card.classList.toggle('changed', isEquipTouched(it)); }

      select.addEventListener('change', function () {
        var newFlags = Number(select.value) >>> 0;
        var oldFlags = it.flags >>> 0;
        var oldBase = oldFlags & 0x7fffffff;
        var newBase = newFlags & 0x7fffffff;
        var newMode = BotWSave.modifierValueMode(newFlags);
        var oldMode = BotWSave.modifierValueMode(oldFlags);
        var newValue;
        if (newFlags === 0) newValue = 0;
        else if (newBase === oldBase) newValue = it.flagsV;
        else if (newMode === 'bonus') newValue = oldMode === 'bonus' ? Math.min(999, it.flagsV) : 10;
        else if (newMode === 'advanced') newValue = BotWSave.modifierDefaultValue(newFlags);
        else newValue = 0;
        save.setModifier(it.cat, it.local, newFlags, newValue);
        it.flags = newFlags;
        it.flagsV = newValue;

        // 局部更新这张卡：不重建列表，滚动位置与焦点都保住
        value.value = newValue;
        value.disabled = newMode === 'none';
        value.max = newMode === 'bonus' ? 999 : 4294967295;
        value.min = 0;
        var hintEl = card.querySelector('.value-hint');
        if (hintEl) {
          hintEl.textContent = newMode === 'none' ? 'Atribut ini tidak butuh nilai'
            : newMode === 'advanced' ? 'Nilai lanjutan (pengali di dalam game)' : 'Bonus serangan / ketahanan / pertahanan';
        }
        var badgeEl = card.querySelector('.ec-head > .badge');
        if (badgeEl) {
          badgeEl.className = 'badge ' + (newFlags === 0 ? 'dim' : 'ec-mod');
          badgeEl.textContent = newFlags === 0 ? 'Tanpa atribut' : BotWSave.modifierInfo(newFlags).name;
        }
        syncCard();
        updateDirty();
      });

      value.addEventListener('input', function () {
        if (value.value === '') return;
        var mode = BotWSave.modifierValueMode(it.flags);
        if (mode === 'none') return;
        var max = mode === 'bonus' ? 999 : 4294967295;
        var v = clamp(value.value, 0, max);
        save.setModifier(it.cat, it.local, it.flags, v);
        it.flagsV = v;
        syncCard();
        updateDirty();
      });
      value.addEventListener('blur', function () { value.value = it.flagsV; });

      function applyDur(pct) {
        pct = clamp(pct, 0, 100);
        var qty = BotWSave.percentToDurability(pct);
        save.setQuantity(it.gi, qty);
        it.qty = qty;
        range.value = pct;
        durNum.value = pct;
        syncCard();
        updateDirty();
      }
      range.addEventListener('input', function () { applyDur(range.value); });
      durNum.addEventListener('input', function () { if (durNum.value !== '') applyDur(durNum.value); });
      durNum.addEventListener('blur', function () { durNum.value = BotWSave.durabilityToPercent(it.qty); });
      full.addEventListener('click', function () { applyDur(100); });
    });
  }

  /* ================= 05 坐标瞬移（实验） ================= */
  function renderTeleport() {
    var pos = save ? save.getPosition() : null;
    var map = save ? save.getMap() : '';
    var mapType = save ? save.getMapType() : '';
    var can = !!save && !!pos && mapType === 'MainField';
    var grid = pos ? BotWSave.guessMapGrid(pos.x, pos.z) : '—';
    var disabled = (!can || !state.teleportEnabled) ? ' disabled' : '';
    var warning = !save
      ? '<div class="warn-box">Tersedia setelah save dimuat; yang diubah adalah koordinat di save, baru berlaku setelah diekspor dan di-load, bukan teleportasi instan saat game berjalan.</div>'
      : (can
        ? '<div class="warn-box">Yang diubah adalah koordinat di save, baru berlaku setelah diekspor dan di-load, bukan teleportasi instan saat game berjalan.Koordinat yang salah bisa membuatmu jatuh ke void/air; backup dulu sebelum mengubah.</div>'
        : '<div class="warn-box">Save saat ini tidak berada di peta utama (' + esc(mapType || 'tidak diketahui') + '), teleportasi koordinat belum didukung. Kembali ke peta utama dulu lalu simpan.</div>');

    $('moduleView').innerHTML =
      moduleHead('05', 'Teleportasi Koordinat', 'Modul eksperimental: untuk sementara hanya mengubah X/Y/Z; keputusan dipertahankan atau tidak setelah pengujian.',
        '<span class="badge warn">Eksperimental</span>') +
      warning +
      '<div class="panel-card">' +
      '<div class="readonly-row"><span>Koordinat saat ini: <b>' + (pos ? pos.x.toFixed(2) + ' / ' + pos.y.toFixed(2) + ' / ' + pos.z.toFixed(2) : '—') + '</b></span>' +
      '<span>Kotak peta: <b>' + esc(grid) + '</b></span><span>Tipe peta: <b>' + esc(mapType || '—') + '</b></span><span>Nama peta: <b>' + esc(map || '—') + '</b></span></div>' +
      '<label class="switch-row"><input type="checkbox" id="tpEnable"' + (state.teleportEnabled ? ' checked' : '') + (can ? '' : ' disabled') + '> Aktifkan ubah koordinat (eksperimental)</label>' +
      '<div class="teleport-grid">' +
      '<div class="coord-field"><label for="tpX">X</label><input id="tpX" type="number" step="0.1" value="' + (pos ? pos.x.toFixed(2) : '') + '"' + disabled + '></div>' +
      '<div class="coord-field"><label for="tpY">Y (tinggi)</label><input id="tpY" type="number" step="0.1" value="' + (pos ? pos.y.toFixed(2) : '') + '"' + disabled + '></div>' +
      '<div class="coord-field"><label for="tpZ">Z</label><input id="tpZ" type="number" step="0.1" value="' + (pos ? pos.z.toFixed(2) : '') + '"' + disabled + '></div>' +
      '</div>' +
      '<label class="switch-row"><input type="checkbox" id="tpAutoMap"' + (state.teleportAutoMap ? ' checked' : '') + (can ? '' : ' disabled') + '> Perbarui kotak peta juga (MainField)</label>' +
      '<div class="toolbar-row"><button type="button" id="tpApply" class="btn gold"' + (can && state.teleportEnabled ? '' : ' disabled') + '>Terapkan Koordinat</button>' +
      '<button type="button" id="tpCurrent" class="btn ghost"' + (can ? '' : ' disabled') + '>Isi Koordinat Saat Ini</button></div>' +
      '<p class="note">Untuk sementara hanya menulis XYZ dan menghitung kotak peta otomatis; jika pendaratan di game tidak tepat, pertimbangkan menambah tipe peta. Kotak peta diperkirakan dari x/z: <b>' + esc(grid) + '</b>. </p>' +
      '</div>';

    var enable = $('tpEnable');
    enable.addEventListener('change', function () {
      state.teleportEnabled = enable.checked;
      if (!state.teleportEnabled) {
        // 还原到载入时的坐标/地图
        if (teleportOriginal) {
          save.setPosition(teleportOriginal.x, teleportOriginal.y, teleportOriginal.z);
          save.setMap(teleportOriginal.map, teleportOriginal.mapType);
        }
        save.setTeleportEnabled(false);
        updateDirty();
      }
      renderTeleport();
    });
    $('tpAutoMap').addEventListener('change', function () {
      state.teleportAutoMap = this.checked;
    });
    $('tpCurrent').addEventListener('click', function () {
      var p = pos;
      if (!p) return;
      $('tpX').value = p.x.toFixed(2);
      $('tpY').value = p.y.toFixed(2);
      $('tpZ').value = p.z.toFixed(2);
    });
    $('tpApply').addEventListener('click', function () {
      var x = Number($('tpX').value), y = Number($('tpY').value), z = Number($('tpZ').value);
      if (!isFinite(x) || !isFinite(y) || !isFinite(z)) { toast('Koordinat harus berupa angka', true); return; }
      if (Math.abs(x) > 10000 || Math.abs(z) > 10000 || y < -1000 || y > 3000) { toast('Koordinat di luar rentang wajar, ditolak', true); return; }
      if (!save.setPosition(x, y, z)) { toast('Gagal menulis koordinat', true); return; }
      if (state.teleportAutoMap) {
        if (!save.setMap(BotWSave.guessMapGrid(x, z), 'MainField')) { toast('Gagal menulis kotak peta', true); return; }
      }
      save.setTeleportEnabled(true);
      updateDirty();
      renderTeleport();
      toast('Koordinat tertulis; ekspor lalu load untuk menguji');
    });
  }

  /* ================= 载入 / 导出 ================= */
  function loadBytes(u8, name, meta) {
    if (!(u8 instanceof Uint8Array)) u8 = new Uint8Array(u8);
    var s = BotWSave.fromBuffer(u8);
    if (!s.load()) {
      toast('Save tidak dikenali (versi / endianness tidak cocok, atau bukan game_data.sav)', true);
      return false;
    }
    save = s;
    originalBytes = u8.slice();
    // 原始档单独解析一份常驻：改动明细靠它与当前档对比，不重复读 1MB
    origSave = BotWSave.fromBuffer(originalBytes.slice());
    origIndex = {};
    if (origSave.load()) {
      origSave.items.forEach(function (it) { origIndex[it.gi] = it; });
    } else {
      origSave = null;
    }
    fileName = name || 'game_data.sav';
    fileSize = u8.length;
    fileModified = meta && meta.modified ? meta.modified : 0;
    saveSource = (meta && meta.source) || 'file';
    savePath = (meta && meta.path) || '';
    saveSlot = (meta && meta.slot) || slotFromPath(savePath);
    loadedAt = Date.now();
    state.module = 'info';
    state.equipCat = 'weapons';
    state.equipCols = window.innerWidth < 1180 ? 1 : 2;
    state.itemCat = 'ingredient';
    state.foodCat = 'dish';
    state.itemSearch = '';
    state.foodSearch = '';
    state.teleportEnabled = false;
    state.teleportAutoMap = true;
    state.changeOpen = false;
    save.setTeleportEnabled(false);
    var p = save.getPosition();
    teleportOriginal = p ? { x: p.x, y: p.y, z: p.z, map: save.getMap(), mapType: save.getMapType() } : null;
    renderAll();
    toast('Dimuat v' + save.version + ' · ' + save.platform + ' · ' + save.items.length + ' item');
    return true;
  }

  function loadFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      loadBytes(new Uint8Array(reader.result), file.name || 'game_data.sav', { size: file.size, modified: file.lastModified });
    };
    reader.readAsArrayBuffer(file);
  }

  function downloadBytes(bytes, name) {
    var blob = new Blob([bytes], { type: 'application/octet-stream' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 200);
  }

  // 导出摘要：与改动明细共用同一份结构化清单
  function summarizeChanges() {
    return collectChanges().map(function (c) { return c.n + ' ' + c.from + ' → ' + c.to; });
  }

  function downloadBackup() {
    if (!originalBytes) return;
    downloadBytes(originalBytes, 'game_data_original.sav');
    toast('Backup save asli diunduh: game_data_original.sav (' + formatBytes(originalBytes.length) + ')');
  }

  function downloadModified() {
    if (!save) return;
    var check = save.validateDiff(originalBytes);
    if (!check.ok) {
      toast('Ekspor dibatalkan: terdeteksi perubahan di luar daftar putih (' + check.bad.length + ' byte), harap laporkan', true);
      console.error('[BOTW] blocked diff', check.bad.slice(0, 40));
      return;
    }
    if (check.diff === 0) { toast('Tidak ada perubahan, tidak perlu ekspor'); return; }
    var changes = summarizeChanges();
    downloadBytes(save.getArrayBuffer(), 'game_data.sav');
    var summary = changes.length
      ? changes.slice(0, 3).join('; ') + (changes.length > 3 ? '; + ' + (changes.length - 3) + ' lainnya' : '')
      : 'Tidak ada perubahan';
    toast('game_data.sav diunduh (' + formatBytes(fileSize) + '): ' + summary + '. Tutup emulator, timpa slot yang sesuai, lalu muat ulang untuk memastikan.', false, 6500);
  }

  function resetChanges() {
    if (!originalBytes) return;
    var s = BotWSave.fromBuffer(originalBytes.slice());
    if (!s.load()) { toast('Gagal mengembalikan', true); return; }
    save = s;
    save.setTeleportEnabled(false);
    state.teleportEnabled = false;
    var p = save.getPosition();
    teleportOriginal = p ? { x: p.x, y: p.y, z: p.z, map: save.getMap(), mapType: save.getMapType() } : null;
    renderAll();
    toast('Dikembalikan ke kondisi saat dimuat');
  }

  /* ================= xnavi 最新存档 ================= */
  var NAVI_PORTS = [8766, 8767, 8768, 8769, 8770];

  function resolveNaviSaveUrl() {
    if (location.protocol === 'file:') return Promise.resolve(null);
    // 由 xnavi 自己托管 /botw/ 时，同源 /save 最稳（端口被顺延也能用）
    if (location.pathname.indexOf('/botw/') === 0 || NAVI_PORTS.indexOf(Number(location.port)) >= 0) {
      return Promise.resolve('/save');
    }
    // 在线版打开时：并发探测 8766~8770，按 app=="xnavi" 指纹找到真实端口
    var probes = NAVI_PORTS.map(function (port) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var t = ctrl ? setTimeout(function () { ctrl.abort(); }, 1200) : null;
      return fetch('http://127.0.0.1:' + port + '/pos?who=save-edit', {
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (!r.ok) return null;
        return r.json().then(function (j) {
          return (j && (!j.app || j.app === 'xnavi')) ? ('http://127.0.0.1:' + port + '/save') : null;
        });
      }).catch(function () { return null; }).finally(function () { if (t) clearTimeout(t); });
    });
    return Promise.all(probes).then(function (urls) {
      for (var i = 0; i < urls.length; i++) {
        if (urls[i]) return urls[i];
      }
      return 'http://127.0.0.1:8766/save';
    });
  }

  function setNaviBusy(on) {
    ['btnFromNavi', 'btnFromNavi2'].forEach(function (id) {
      var b = $(id);
      if (!b) return;
      b.disabled = !!on;
      b.textContent = on ? 'Membaca dari xnavi…' : 'Baca save terbaru dari xnavi';
    });
  }

  function loadFromNavi() {
    var notice = $('naviNotice');
    if (location.protocol === 'file:') {
      if (notice) notice.classList.remove('hidden');
      toast('Saat ini file://, tidak bisa terhubung ke xnavi lokal; buka lewat http://127.0.0.1:8766/botw/save-edit/editor.html.', true, 6500);
      return;
    }
    if (notice) notice.classList.add('hidden');
    setNaviBusy(true);
    toast('Meminta save terbaru dari xnavi…', false, 4000);
    var timer = null;
    resolveNaviSaveUrl().then(function (url) {
      var ctrl = window.AbortController ? new AbortController() : null;
      timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 5000) : null;
      return fetch(url + '?t=' + Date.now(), { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var path = '';
        try { path = r.headers.get('X-Save-Path') || ''; } catch (e) { /* CORS 未暴露 */ }
        return r.arrayBuffer().then(function (ab) { return { ab: ab, path: path }; });
      })
      .then(function (out) {
        if (timer) clearTimeout(timer);
        setNaviBusy(false);
        var ok = loadBytes(new Uint8Array(out.ab), 'game_data.sav', {
          source: 'xnavi',
          path: out.path,
          slot: slotFromPath(out.path),
          modified: Date.now()
        });
        if (!ok) return;
        toast('Save terbaru dibaca dari xnavi' + (saveSlot ? ' · Slot ' + saveSlot : '') +
          ' · ' + BotWSave.formatPlaytime(save.getPlaytime()) + ' · ' + save.items.length + ' item', false, 5000);
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        setNaviBusy(false);
        toast('Tidak bisa terhubung ke xnavi. Pastikan xnavi sudah berjalan; atau pilih file manual lewat "Buka Save".' +
          (err && err.name === 'AbortError' ? ' (timeout)' : ''), true, 6500);
      });
  }

  /* ================= 初始化 ================= */
  function bindShell() {
    $('btnOpen').onclick = function () { $('fileInput').click(); };
    $('btnOpen2').onclick = function (e) { e.stopPropagation(); $('fileInput').click(); };
    if ($('btnFromNavi')) $('btnFromNavi').onclick = loadFromNavi;
    if ($('btnFromNavi2')) $('btnFromNavi2').onclick = function (e) { e.stopPropagation(); loadFromNavi(); };
    $('fileInput').onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) loadFile(f);
      e.target.value = '';
    };
    $('btnDownload').onclick = downloadModified;
    $('btnMobileDownload').onclick = downloadModified;
    $('btnBackup').onclick = downloadBackup;
    $('btnReset').onclick = resetChanges;
    $('btnRail').onclick = openRail;
    $('btnRailClose').onclick = closeRail;
    $('railScrim').onclick = closeRail;
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeRail(); });

    var banner = $('loadBanner');
    if (banner) {
      banner.addEventListener('click', function (e) {
        if (e.target && e.target.closest('button')) return;
        $('fileInput').click();
      });
    }
    var mainEl = $('main');
    if (mainEl) {
      ['dragover', 'dragenter'].forEach(function (ev) {
        mainEl.addEventListener(ev, function (e) {
          e.preventDefault();
          if (banner) banner.classList.add('drag');
        });
      });
      ['dragleave', 'drop'].forEach(function (ev) {
        mainEl.addEventListener(ev, function (e) {
          e.preventDefault();
          if (ev === 'drop' || !e.relatedTarget || !mainEl.contains(e.relatedTarget)) {
            if (banner) banner.classList.remove('drag');
          }
        });
      });
      mainEl.addEventListener('drop', function (e) {
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) loadFile(f);
      });
    }
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('drop', function (e) { e.preventDefault(); });
  }

  function init() {
    bindShell();
    renderAll();
  }

  window.BOTW_EDITOR = {
    loadBytes: loadBytes,
    getSave: function () { return save; },
    getOriginal: function () { return originalBytes; },
    getChanges: collectChanges,
    downloadModified: downloadModified,
    downloadBackup: downloadBackup,
    reset: resetChanges,
    setModule: function (id) { state.module = id; renderNav(); renderModule(); }
  };

  init();
})();
