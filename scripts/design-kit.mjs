// Generated design kit · sha256 ff1a121ba15395214d3d1dcd32c1f16d7124b82bd8105c00829a0bae663954d7 · edit the shared template only
/*
 * [INPUT] 项目自带的样例、主题、来源与状态定义
 * [OUTPUT] 单文件离线设计手册与可检查的场景目录
 * [ROLE] 独立开发工具，生成时嵌入样例，产品无需加载
 * [POS] 设计手册共用展示层
 * [PROTOCOL] 同步工具维护此文件，项目差异只写在入口与样例中
 */
import { readFileSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';

export function prepareGuide(root, config) {
  root = realpathSync(root);
  const used = new Set();
  if (
    config.minWidth != null &&
    (!Number.isInteger(config.minWidth) || config.minWidth < 1 || config.minWidth >= 1000)
  )
    throw Error('无效的手册预览最小宽度');
  const samples = config.samples.map((item) => {
    if (!/^[a-z][\w-]*$/.test(item.id) || used.has(item.id))
      throw Error('重复或无效的样例 ' + item.id);
    used.add(item.id);
    if (
      !item.name ||
      !item.states?.length ||
      !item.sources?.length ||
      (!item.native && !config.assets[item.app]?.js)
    )
      throw Error('样例不完整 ' + item.id);
    if (!item.native && (!item.selector || !Number.isFinite(item.height) || item.height <= 0))
      throw Error('缺少测量对象或高度 ' + item.id);
    const fields = new Set();
    for (const [name, label, initial, choices] of item.fields || []) {
      if (
        !name ||
        !label ||
        fields.has(name) ||
        !['string', 'boolean'].includes(typeof initial) ||
        (choices && !choices.includes(initial))
      )
        throw Error('参数缺失或重复 ' + item.id + '/' + name);
      fields.add(name);
    }
    const states = new Set();
    for (const [key, label, rule] of item.states) {
      if (!/^[\w-]+$/.test(key) || !label || !rule || states.has(key))
        throw Error('状态缺失或重复 ' + item.id + '/' + key);
      states.add(key);
      if (item.native && !['light', 'dark'].every((mode) => item.native[mode]?.[key]))
        throw Error('缺少原生快照 ' + key);
    }
    const sources = item.sources.map((ref) => {
      const [path, symbol] = ref.split('#');
      const target = resolve(root, path);
      if (!path || isAbsolute(path) || relative(root, target).startsWith('..'))
        throw Error('来源越界 ' + path);
      if (relative(root, realpathSync(target)).startsWith('..')) throw Error('来源越界 ' + path);
      const source = readFileSync(target, 'utf8');
      const n = symbol ? source.split('\n').findIndex((line) => line.includes(symbol)) : 0;
      if (n < 0 || !source.trim()) throw Error('来源已失效 ' + ref);
      return { path, line: n + 1, symbol };
    });
    return { ...item, sources };
  });
  if (!config.name || !samples.length) throw Error('空手册');
  const catalog = {
    name: config.name,
    samples: samples.map(({ native, ...item }) => ({
      ...item,
      native: !!native,
    })),
  };
  const json = JSON.stringify({ ...config, samples }).replaceAll('<', '\\u003c');
  const html =
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; frame-src \'self\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; font-src data:; img-src data: blob:; form-action \'none\'; base-uri \'none\'"><title>设计手册</title><style>' +
    style +
    '</style><body><script>(' +
    show.toString().replace(/<\/script/gi, '<\\/script') +
    ')(' +
    json +
    ',' +
    JSON.stringify(child.toString()) +
    ')</script></body></html>';
  return { html, catalog };
}
// The project supplies its existing Vite build function. Native and DOM-only projects need no Vite.
export async function bundleViteSample(build, root, entry) {
  const result = await build({
    root,
    configFile: false,
    envFile: false,
    publicDir: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      cssCodeSplit: false,
      lib: { entry: join(root, entry), name: 'DesignSample', formats: ['iife'] },
    },
  });
  const files = [result].flat().flatMap((part) => part.output);
  const scripts = files.filter((file) => file.type === 'chunk');
  const sheets = files.filter((file) => file.type === 'asset' && file.fileName.endsWith('.css'));
  if (scripts.length !== 1 || !sheets.length || files.length !== 1 + sheets.length)
    throw Error('样例需要一个内联脚本、配套样式，且不能依赖外部资源 ' + entry);
  return { js: scripts[0].code, css: sheets.map((file) => file.source).join('\n') };
}

export function writeGuide(root, destination, config) {
  const { html, catalog } = prepareGuide(root, config);
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(destination, 'index.html'), html);
  writeFileSync(join(destination, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
  console.log(
    catalog.name,
    catalog.samples.length,
    '组样例',
    catalog.samples.reduce((n, i) => n + i.states.length, 0),
    '个状态',
    join(destination, 'index.html'),
  );
}

// Executed inside an opaque-origin frame. Only geometry, semantic colors and test markers leave it.
function child(input, js) {
  const send = (data) => parent.postMessage({ sample: input.id, ...data }, '*');
  window.demo = input;
  window.labVisit = (key) => send({ visit: key });
  window.open = () => null;
  window.fetch = async () => {
    throw Error('离线样例禁止访问服务');
  };
  document.documentElement.style.colorScheme = input.theme;
  document.documentElement.dataset.theme = input.theme;
  document.documentElement.lang = input.language;
  for (const ev of ['error', 'unhandledrejection'])
    window.addEventListener(ev, (e) => send({ error: e.message || String(e.reason) }));
  document.addEventListener(
    'click',
    (e) => {
      if (e.target.closest?.('a[href],input[type=file]')) e.preventDefault();
    },
    true,
  );
  // CSS may still contain light-dark() or color-mix() in a computed custom property.
  // Resolve the actual theme before canvas conversion. The probe must not trigger our observer.
  const host = document.createElement('span');
  host.hidden = true;
  const probe = document.createElement('span');
  probe.style.colorScheme = input.theme;
  host.attachShadow({ mode: 'closed' }).append(probe);
  document.body.append(host);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  function color(raw) {
    if (!CSS.supports('color', raw)) return '';
    probe.style.color = raw;
    ctx.fillStyle = getComputedStyle(probe).color;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillRect(0, 0, 1, 1);
    const bytes = ctx.getImageData(0, 0, 1, 1).data;
    return (
      '#' +
      Array.from(bytes.slice(0, bytes[3] === 255 ? 3 : 4), (v) => v.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase()
    );
  }
  let last = '',
    queued = false,
    watched;
  const resize = new ResizeObserver(schedule);
  function measure() {
    queued = false;
    const target = document.querySelector(input.selector);
    if (!target) {
      if (last) {
        last = '';
        send({ absent: true });
      }
      return;
    }
    if (watched !== target) {
      resize.disconnect();
      resize.observe(target);
      watched = target;
    }
    const css = getComputedStyle(target);
    const box = target.getBoundingClientRect();
    const palette = input.colors.map(([label, key]) => [
      label,
      color(css.getPropertyValue(key).trim()),
      key,
    ]);
    const metrics = [
      ['尺寸', Math.round(box.width) + ' × ' + Math.round(box.height)],
      ['圆角', css.borderTopLeftRadius],
      ['字号', css.fontSize],
      ['字重', css.fontWeight],
      ['行高', css.lineHeight],
      ['底色', color(css.backgroundColor)],
    ];
    const next = JSON.stringify([palette, metrics]);
    if (last !== next) {
      last = next;
      send({ palette, metrics });
    }
  }
  function schedule() {
    if (!queued) {
      queued = true;
      requestAnimationFrame(measure);
    }
  }
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  for (const e of ['resize', 'transitionend', 'input', 'change', 'focusin', 'focusout'])
    window.addEventListener(e, schedule);
  const script = document.createElement('script');
  script.textContent = js;
  document.body.append(script);
  script.remove();
  schedule();
}

function show(book, boot) {
  const make = (name, text, cls) => {
    const el = document.createElement(name);
    if (text !== undefined) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const get = (id) => document.getElementById(id);
  const button = (text, click) => {
    const b = make('button', text);
    b.type = 'button';
    b.onclick = click;
    return b;
  };
  const active = (node, on) => node.setAttribute('aria-pressed', String(on));
  document.title = book.name + ' · 设计手册';
  document.body.innerHTML =
    '<main><header><div><b id="product"></b><h1>设计手册</h1></div><div class="tools"><button id="language" type="button">EN</button><button id="theme" type="button">深色</button></div></header><p id="principle"></p><nav id="topics" aria-label="组件"></nav><section id="colors"><h2>语义颜色</h2><div id="palette"></div></section><details id="scale" hidden><summary>字阶与间距</summary><div class="grid"><div id="type"></div><div id="spacing"></div></div></details><section class="sample"><div class="row"><div><h2 id="title"></h2><span id="kind"></span></div><div class="tools"><button id="compare" type="button">并排对照</button><button id="reset" type="button">重置</button></div></div><div id="states" role="group" aria-label="状态"></div><p id="rule" aria-live="polite"></p><details id="params"><summary>调节参数</summary><div id="fields"></div></details><div id="error" role="alert" hidden></div><div id="canvas"></div><label id="size">宽度上限<input id="width" type="range" aria-label="预览宽度" min="240" max="1000" value="1000" step="20"><output id="sizeValue"></output></label><p id="note"></p><details><summary>实现与样式来源</summary><div id="source"></div></details></section></main>';
  get('product').textContent = book.name;
  get('principle').textContent = book.intro;
  let sample,
    variant,
    values,
    comparing = false;
  let theme = window.lab?.theme || 'light',
    language = window.lab?.language || 'zh-CN';
  const list = book.samples;
  const [start, sub] = ((window.lab?.focus || location.hash.slice(1)) + '').split('/');
  const visits = new Set();
  window.seen = visits;
  const initial = list.find((s) => s.id === start) || list[0];
  if (!book.bilingual) get('language').hidden = true;
  function showColor(pairs) {
    const palette = get('palette');
    palette.replaceChildren();
    for (const [name, value, key] of pairs) {
      const cell = make('div');
      cell.title = key;
      const block = make('span');
      block.style.background = value || 'transparent';
      cell.append(block, make('strong', name), make('code', value || '未解析'));
      palette.append(cell);
    }
    const accent = pairs.find((p) => p[0] === '强调色')?.[1];
    if (accent) document.documentElement.style.setProperty('--accent', accent);
    get('colors').hidden = !pairs.length;
  }
  function drawMetrics(node, pairs) {
    node.replaceChildren();
    for (const [label, value] of pairs) {
      const row = make('span', label + ' ');
      row.append(make('code', value));
      node.append(row);
    }
  }
  function attributes() {
    const inputs = get('fields');
    inputs.replaceChildren();
    const definitions = (sample.fields || []).filter(
      ([key]) => !variant[4] || variant[4].includes(key),
    );
    get('params').hidden = !definitions.length;
    for (const [key, title, base, options] of definitions) {
      const row = make('label', title);
      const field = make(options ? 'select' : 'input');
      field.name = key;
      field.setAttribute('aria-label', title);
      if (options) for (const value of options) field.add(new Option(value, value));
      const bool = typeof base === 'boolean';
      if (bool) {
        field.type = 'checkbox';
        field.checked = values[key] ?? base;
      } else {
        field.value = values[key] ?? base;
        if (!options) field.maxLength = 150;
      }
      field.onchange = () => {
        values[key] = bool ? field.checked : field.value;
        render();
      };
      row.append(field);
      inputs.append(row);
    }
  }
  function route() {
    const path = sample.id + '/' + variant[0];
    if (window.parent !== window) parent.postMessage({ lab: 'guide', path, theme, language }, '*');
    else
      try {
        history.replaceState(null, '', '#' + path);
      } catch {}
  }
  function choose(value) {
    variant = value;
    values = Object.fromEntries((sample.fields || []).map(([key, , base]) => [key, base]));
    Object.assign(values, value[3] || {});
    for (const el of get('states').children) active(el, el.dataset.state === value[0]);
    get('rule').textContent = value[2];
    attributes();
    route();
    render();
  }
  function select(entry, state) {
    sample = entry;
    for (const b of get('topics').children) active(b, b.dataset.topic === entry.id);
    get('title').textContent = entry.name;
    get('note').textContent = entry.note || '';
    get('note').hidden = !entry.note;
    get('kind').textContent = entry.native ? '原生离屏预览' : entry.kind || '交互样例';
    get('source').replaceChildren(
      ...entry.sources.map(({ path, line, symbol }) => {
        const p = make('p');
        p.append(make('code', path + ':' + line));
        if (symbol) p.append(make('span', symbol));
        return p;
      }),
    );
    get('states').replaceChildren(
      ...entry.states.map((v) => {
        const b = button(v[1], () => choose(v));
        b.dataset.state = v[0];
        return b;
      }),
    );
    get('params').open = false;
    get('params').hidden = !entry.fields?.length;
    get('size').hidden = !!entry.native;
    get('language').hidden = !book.bilingual || !!entry.native;
    get('palette').replaceChildren();
    get('colors').hidden = !entry.colors?.length;
    choose(entry.states.find((v) => v[0] === state) || entry.states[0]);
  }
  for (const item of list) {
    const b = button(item.name, () => select(item));
    b.dataset.topic = item.id;
    get('topics').append(b);
  }
  const frames = new Map();
  function setWidth() {
    const val = Number(get('width').value);
    get('sizeValue').textContent = val === 1000 ? '自适应' : val + ' px';
    get('width').setAttribute('aria-valuetext', get('sizeValue').textContent);
    document.documentElement.style.setProperty('--frameWidth', val === 1000 ? '100%' : val + 'px');
  }
  function render(keepCurrent = false) {
    const keep = keepCurrent ? get('canvas').lastElementChild : null;
    for (const [key, info] of frames) if (!keep || info.side !== '当前') frames.delete(key);
    for (const child of [...get('canvas').children]) if (child !== keep) child.remove();
    get('error').hidden = true;
    get('error').textContent = '';
    document.documentElement.dataset.mode = theme;
    get('theme').textContent = theme === 'light' ? '深色' : '浅色';
    get('language').textContent = language === 'en' ? '中文' : 'EN';
    active(get('compare'), comparing);
    get('canvas').classList.toggle('paired', comparing);
    const base = sample.states[0];
    const choices = comparing
      ? [
          [
            base,
            {
              ...Object.fromEntries((sample.fields || []).map(([k, , v]) => [k, v])),
              ...base[3],
            },
            '基准',
          ],
          [variant, values, '当前'],
        ]
      : [[variant, values, '当前']];
    for (const [v, props, side] of choices) {
      if (keep && side === '当前') {
        keep.querySelector('h3')?.remove();
        if (comparing) keep.prepend(make('h3', side + ' · ' + v[1]));
        continue;
      }
      const pane = make('section', undefined, 'pane'),
        meta = make('div', undefined, 'metrics');
      if (comparing) pane.append(make('h3', side + ' · ' + v[1]));
      const view = make('div', undefined, 'view');
      pane.append(view, meta);
      get('canvas').insertBefore(pane, keep);
      if (sample.native) {
        const image = make('img');
        image.alt = sample.name + ' · ' + v[1];
        const shot = sample.native[theme][v[0]];
        if (shot.width) image.width = shot.width;
        image.src = 'data:image/png;base64,' + shot.image;
        view.append(image);
        drawMetrics(meta, shot.metrics);
        if (side === '当前') showColor(shot.colors || []);
        continue;
      }
      const frame = make('iframe');
      frame.title = sample.name + ' · ' + v[1] + ' · ' + side;
      frame.sandbox = 'allow-scripts';
      frame.referrerPolicy = 'no-referrer';
      frame.allow =
        "clipboard-read 'none'; clipboard-write 'none'; camera 'none'; microphone 'none'; geolocation 'none'";
      const asset = book.assets[sample.app];
      const payload = {
        id: sample.id,
        state: v[0],
        props,
        theme,
        language,
        selector: sample.selector,
        colors: sample.colors || [],
      };
      const call =
        '(' + boot + ')(' + JSON.stringify(payload) + ',' + JSON.stringify(asset.js) + ')';
      frame.srcdoc =
        '<!doctype html><html lang="' +
        language +
        '"><meta charset="utf-8"><style>' +
        asset.css
          .replace(/@media\s*\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)/gi, (_, mode) =>
            theme === mode ? '@media all ' : '@media not all ',
          )
          .replace(/<\/style/gi, '<\\/style') +
        '</style><body><div id="root"></div><script>' +
        call.replace(/<\/script/gi, '<\\/script') +
        '<\/script>';
      frame.style.height = sample.height + 'px';
      view.append(frame);
      frames.set(frame.contentWindow, { meta, side });
    }
    setWidth();
  }
  window.addEventListener('message', (e) => {
    const info = frames.get(e.source);
    if (!info || !e.data || e.data.sample !== sample.id) return;
    const { error, visit, palette, metrics, absent } = e.data;
    if (error) {
      get('error').hidden = false;
      get('error').textContent = error;
    }
    if (visit) {
      visits.add(visit);
      if (window.parent !== window)
        parent.postMessage({ lab: 'visit', key: visit, id: 'guide' }, '*');
    }
    if (palette && info.side === '当前') showColor(palette);
    if (metrics) drawMetrics(info.meta, metrics);
    if (absent) info.meta.textContent = '当前状态未显示测量对象';
  });
  if (book.minWidth) {
    get('width').min = String(book.minWidth);
    document.documentElement.style.setProperty('--frameMinWidth', book.minWidth + 'px');
  }
  get('width').oninput = setWidth;
  get('compare').onclick = () => {
    comparing = !comparing;
    render(true);
  };
  get('theme').onclick = () => {
    theme = theme === 'light' ? 'dark' : 'light';
    render();
    route();
  };
  get('language').onclick = () => {
    language = language === 'en' ? 'zh-CN' : 'en';
    render();
    route();
  };
  get('reset').onclick = () => {
    get('width').value = '1000';
    comparing = false;
    choose(sample.states[0]);
  };
  if (book.scale) {
    get('scale').hidden = false;
    for (const [role, type] of Object.entries(book.scale.type)) {
      const text = make('span', role);
      Object.assign(text.style, type);
      const row = make('div');
      row.append(
        text,
        make('code', type.fontSize + ' / ' + type.lineHeight + ' · ' + type.fontWeight),
      );
      get('type').append(row);
    }
    for (const [role, value] of Object.entries(book.scale.spacing)) {
      const swatch = make('i');
      swatch.style.width = value;
      const row = make('div');
      row.append(make('span', role), make('code', value), swatch);
      get('spacing').append(row);
    }
  }
  select(initial, sub);
}

const style = `:root{--page:#fff;--text:#232328;--mute:#64646e;--line:#e6e6e9;--faint:#f7f7f9;--accent:var(--text);color-scheme:light}
:root[data-mode=dark]{--page:#19191d;--text:#f4f4f6;--mute:#babac2;--line:#39393e;--faint:#232328;color-scheme:dark}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;font:14px/1.6 system-ui,-apple-system,sans-serif;color:var(--text);background:var(--page)}
main{width:min(1080px,100%);margin:auto;padding:clamp(16px,3.3vw,40px) clamp(16px,4vw,54px) 44px}
button,input,select,summary{font:inherit;color:inherit;cursor:pointer}
button,select,input:not([type=range]):not([type=checkbox]){border:1px solid var(--line);border-radius:9px;background:var(--page);padding:6px 12px}
button{font-weight:500;min-height:34px}
button:hover{background:var(--faint)}
button[aria-pressed=true]{color:var(--accent);background:color-mix(in srgb,var(--accent) 9%,var(--page));border-color:transparent}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
header,header>div,.row,.row>div,.tools,nav,#states,#size,.metrics{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
header,.row{justify-content:space-between}
header b{font-weight:700;font-size:23px;letter-spacing:-.5px}
h1,h2,h3,p{margin:0}
h1{font-size:17px;font-weight:500;color:var(--mute);margin-left:6px;padding-left:14px;border-left:1px solid var(--line)}
h2{font-size:18px;font-weight:630}
h3{font-size:13px;margin:3px 0 8px;color:var(--mute);font-weight:500}
#principle,#note,#kind{color:var(--mute)}
#principle{margin:8px 0 20px;text-wrap:pretty}
nav{border-bottom:1px solid var(--line);gap:20px;row-gap:2px}
nav button{padding:7px 1px 10px;border:0;color:var(--mute);border-radius:0;font-size:15px}
nav button[aria-pressed=true]{background:none;box-shadow:inset 0 -2px var(--accent);font-weight:600}
#colors,.sample{padding-top:18px}
#palette{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(92px,100%),1fr));gap:12px;margin:12px 0 20px;min-height:109px}
#palette div{min-width:0}
#palette span{height:56px;display:block;border-radius:10px;box-shadow:0 0 0 1px var(--line) inset;margin-bottom:7px}
#palette strong{display:block;font-weight:520;font-size:13px}
code{font:12px/1.55 ui-monospace,monospace;color:var(--mute);overflow-wrap:anywhere;user-select:all;font-variant-numeric:tabular-nums}
details{padding:13px 0;border-block-start:1px solid var(--line)}
summary{font-weight:530;width:fit-content}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,265px),1fr));gap:10px 42px;margin-top:18px}
.grid>div>div{display:flex;align-items:center;gap:12px;margin-bottom:10px}
.grid code{margin-left:auto}
.grid i{height:18px;background:var(--accent);border-radius:2px}
.grid #spacing>div{display:grid;grid-template-columns:auto 1fr 30px}
.sample{border-top:1px solid var(--line)}
#kind{font-size:13px;margin-left:4px}
#states{gap:4px;margin-top:10px}
#states button{border-color:transparent}
#rule{margin:10px 0 14px;text-wrap:pretty}
#params{border:none;padding:0;margin-bottom:16px;color:var(--mute)}
#params summary{color:var(--accent)}
#fields{display:flex;gap:10px 22px;flex-wrap:wrap;align-items:center;padding-top:12px}
#fields label{display:flex;gap:9px;align-items:center;max-width:100%;color:var(--text)}
input,select{accent-color:var(--accent);min-width:0}
#fields input[type=text],#fields input:not([type]){width:min(250px,48vw);cursor:text}
#fields input[type=checkbox]{width:17px;height:17px}
#canvas{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}
#canvas.paired{grid-template-columns:repeat(2,minmax(0,1fr))}
.view{display:grid;grid-template-columns:minmax(0,1fr);justify-items:safe center;background:var(--faint);border:1px solid var(--line);border-radius:14px;overflow:auto}
iframe{width:100%;min-width:var(--frameMinWidth,0px);max-width:var(--frameWidth);display:block;border:none;background:var(--page);box-shadow:0 0 0 1px var(--line)}
img{display:block;max-width:100%;height:auto;object-fit:contain}
.metrics{gap:6px 18px;margin-top:12px;font-size:13px;color:var(--mute)}
.metrics code{color:var(--text)}
#size{font-size:13px;margin:15px 0;color:var(--mute)}
#size input{max-width:250px;flex:1;margin:0 7px}
#size output{min-width:62px;color:var(--text)}
#note{font-size:13px;margin-block:12px}
#source p{display:flex;gap:8px 18px;flex-wrap:wrap;margin:7px 0;font-size:13px}
#source span{overflow-wrap:anywhere}
#error{color:var(--text);background:var(--faint);padding:12px;margin:14px 0;overflow-wrap:anywhere}
@media(max-width:700px){#canvas.paired{grid-template-columns:minmax(0,1fr)}#palette{grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}#palette span{height:50px}button{padding:5px 8px}#states{gap:0}#kind{margin:0}#product{font-size:20px}h1{font-size:15px;margin-left:1px;padding-left:9px}nav{gap:5px 16px}}
@media(max-width:430px){#palette{grid-template-columns:repeat(3,minmax(0,1fr))}.row{row-gap:8px}#states button{font-size:13px}.tools{gap:4px}#canvas .metrics{gap:3px 12px}#product{font-size:18px}}`;
