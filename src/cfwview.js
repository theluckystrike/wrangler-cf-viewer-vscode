'use strict';
// Offline TOML & JSONC parser, bindings/routes/crons/environments extractor, static findings,
// audit/diff Markdown builders and CSV exporter for wrangler.toml, wrangler.jsonc and wrangler.json.
// Zero Cloudflare API calls, zero Wrangler CLI execution, zero network calls.

const SECRET_KEY_RE = /(SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY|AUTH_?TOKEN|CLIENT_?SECRET|DATABASE_URL|WEBHOOK_SECRET|SIGNING_KEY)/i;
const SAFE_PLACEHOLDER_RE = /^(\$\{[^}]+\}|<[^>]+>|REPLACE_ME|YOUR_[A-Z0-9_]+)$/i;

function stripJsonc(text) {
  let out = '';
  let i = 0;
  let inStr = false;
  let esc = false;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') { out += ' '; i += 1; }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        out += text[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < text.length) { out += '  '; i += 2; }
      continue;
    }
    out += ch;
    i += 1;
  }
  let clean = '';
  inStr = false;
  esc = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j];
    if (inStr) {
      clean += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      clean += ch;
      continue;
    }
    if (ch === ',') {
      let k = j + 1;
      while (k < out.length && /\s/.test(out[k])) k += 1;
      if (out[k] === '}' || out[k] === ']') {
        clean += ' ';
        continue;
      }
    }
    clean += ch;
  }
  return clean;
}

function stripTomlComment(line) {
  let inDouble = false;
  let inSingle = false;
  let esc = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') { inDouble = true; continue; }
    if (ch === "'") { inSingle = true; continue; }
    if (ch === '#') return line.slice(0, i);
  }
  return line;
}

function splitTopLevel(str, sep = ',') {
  const parts = [];
  let cur = '';
  let depth = 0;
  let quote = '';
  let esc = false;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      cur += ch;
      if (esc) esc = false;
      else if (ch === '\\' && quote === '"') esc = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === '[' || ch === '{') { depth += 1; cur += ch; continue; }
    if (ch === ']' || ch === '}') { depth -= 1; cur += ch; continue; }
    if (ch === sep && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function parseTomlValue(raw) {
  const s = raw.trim();
  if (!s) return '';
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^[+-]?\d+$/.test(s)) return Number(s);
  if (/^[+-]?\d+\.\d+$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    const inner = s.slice(1, -1);
    return s.startsWith('"') ? inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : inner;
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ',').map(parseTomlValue);
  }
  if (s.startsWith('{') && s.endsWith('}')) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTopLevel(inner, ',')) {
      const eq = pair.indexOf('=');
      if (eq > 0) {
        const k = pair.slice(0, eq).trim().replace(/^["']|["']$/g, '');
        obj[k] = parseTomlValue(pair.slice(eq + 1));
      }
    }
    return obj;
  }
  return s;
}

function parseToml(text) {
  const root = {};
  let current = root;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    let line = stripTomlComment(lines[i]).trim();
    if (!line) continue;

    // Handle multi-line arrays / inline tables
    const countOpen = (s) => {
      let b = 0;
      let c = 0;
      let q = '';
      let esc = false;
      for (let j = 0; j < s.length; j += 1) {
        const ch = s[j];
        if (q) {
          if (esc) esc = false;
          else if (ch === '\\' && q === '"') esc = true;
          else if (ch === q) q = '';
          continue;
        }
        if (ch === '"' || ch === "'") { q = ch; continue; }
        if (ch === '[') b += 1;
        else if (ch === ']') b -= 1;
        else if (ch === '{') c += 1;
        else if (ch === '}') c -= 1;
      }
      return b + c;
    };

    if (line.startsWith('[[') && line.endsWith(']]')) {
      const pathParts = line.slice(2, -2).trim().split('.').map((p) => p.trim().replace(/^["']|["']$/g, ''));
      let target = root;
      for (let p = 0; p < pathParts.length - 1; p += 1) {
        const key = pathParts[p];
        if (!target[key]) target[key] = {};
        else if (Array.isArray(target[key])) target = target[key][target[key].length - 1];
        if (!Array.isArray(target[key])) target = target[key];
      }
      const last = pathParts[pathParts.length - 1];
      if (!Array.isArray(target[last])) target[last] = [];
      const item = {};
      target[last].push(item);
      current = item;
      continue;
    }

    if (line.startsWith('[') && line.endsWith(']')) {
      const pathParts = line.slice(1, -1).trim().split('.').map((p) => p.trim().replace(/^["']|["']$/g, ''));
      let target = root;
      for (const key of pathParts) {
        if (!target[key] || typeof target[key] !== 'object') target[key] = {};
        target = Array.isArray(target[key]) ? target[key][target[key].length - 1] : target[key];
      }
      current = target;
      continue;
    }

    const eq = line.indexOf('=');
    if (eq > 0) {
      const key = line.slice(0, eq).trim().replace(/^["']|["']$/g, '');
      let valStr = line.slice(eq + 1).trim();
      while (countOpen(valStr) > 0 && i + 1 < lines.length) {
        i += 1;
        valStr += ' ' + stripTomlComment(lines[i]).trim();
      }
      current[key] = parseTomlValue(valStr);
    }
  }
  return root;
}

function findLine(text, needle) {
  if (!needle) return 1;
  const idx = text.indexOf(needle);
  if (idx < 0) return 1;
  let line = 1;
  for (let i = 0; i < idx; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractBindingsFromScope(scopeObj, envName, text, outBindings) {
  if (!scopeObj || typeof scopeObj !== 'object') return;
  const add = (type, name, target, extra) => {
    outBindings.push({
      env: envName,
      type,
      name: String(name || '(unnamed)'),
      target: String(target || ''),
      extra: extra || '',
      line: findLine(text, String(name || target || '')),
    });
  };

  if (Array.isArray(scopeObj.kv_namespaces)) {
    for (const kv of scopeObj.kv_namespaces) {
      if (kv && typeof kv === 'object') add('KV', kv.binding, kv.id || kv.preview_id || '(id)', kv.preview_id ? `preview=${kv.preview_id}` : '');
    }
  }
  if (Array.isArray(scopeObj.r2_buckets)) {
    for (const r2 of scopeObj.r2_buckets) {
      if (r2 && typeof r2 === 'object') add('R2', r2.binding, r2.bucket_name || '(bucket)', r2.jurisdiction || '');
    }
  }
  if (Array.isArray(scopeObj.d1_databases)) {
    for (const d1 of scopeObj.d1_databases) {
      if (d1 && typeof d1 === 'object') add('D1', d1.binding, d1.database_name || d1.database_id || '(db)', d1.database_id ? `id=${d1.database_id}` : '');
    }
  }
  const doList = (scopeObj.durable_objects && Array.isArray(scopeObj.durable_objects.bindings))
    ? scopeObj.durable_objects.bindings
    : (Array.isArray(scopeObj.durable_objects) ? scopeObj.durable_objects : []);
  for (const d of doList) {
    if (d && typeof d === 'object') add('Durable Object', d.name || d.binding, d.class_name || '(class)', d.script_name ? `script=${d.script_name}` : '');
  }
  if (scopeObj.queues && typeof scopeObj.queues === 'object') {
    if (Array.isArray(scopeObj.queues.producers)) {
      for (const q of scopeObj.queues.producers) {
        if (q && typeof q === 'object') add('Queue Producer', q.binding, q.queue || '(queue)', '');
      }
    }
    if (Array.isArray(scopeObj.queues.consumers)) {
      for (const q of scopeObj.queues.consumers) {
        if (q && typeof q === 'object') add('Queue Consumer', q.queue || '(consumer)', q.queue || '(queue)', q.max_batch_size ? `batch=${q.max_batch_size}` : '');
      }
    }
  }
  if (Array.isArray(scopeObj.services)) {
    for (const svc of scopeObj.services) {
      if (svc && typeof svc === 'object') add('Service', svc.binding, svc.service || '(service)', svc.environment ? `env=${svc.environment}` : '');
    }
  }
  if (Array.isArray(scopeObj.vectorize)) {
    for (const vec of scopeObj.vectorize) {
      if (vec && typeof vec === 'object') add('Vectorize', vec.binding, vec.index_name || '(index)', '');
    }
  }
  if (scopeObj.ai && typeof scopeObj.ai === 'object' && scopeObj.ai.binding) {
    add('Workers AI', scopeObj.ai.binding, 'Workers AI', '');
  }
}

function extractRoutesFromScope(scopeObj, envName, text, outRoutes) {
  if (!scopeObj || typeof scopeObj !== 'object') return;
  if (typeof scopeObj.route === 'string') {
    outRoutes.push({ env: envName, pattern: scopeObj.route, customDomain: false, zone: '', line: findLine(text, scopeObj.route) });
  } else if (scopeObj.route && typeof scopeObj.route === 'object') {
    const r = scopeObj.route;
    outRoutes.push({ env: envName, pattern: String(r.pattern || ''), customDomain: !!r.custom_domain, zone: String(r.zone_name || r.zone_id || ''), line: findLine(text, r.pattern || '') });
  }
  if (Array.isArray(scopeObj.routes)) {
    for (const r of scopeObj.routes) {
      if (typeof r === 'string') {
        outRoutes.push({ env: envName, pattern: r, customDomain: false, zone: '', line: findLine(text, r) });
      } else if (r && typeof r === 'object') {
        outRoutes.push({ env: envName, pattern: String(r.pattern || ''), customDomain: !!r.custom_domain, zone: String(r.zone_name || r.zone_id || ''), line: findLine(text, r.pattern || '') });
      }
    }
  }
}

function extractCronsFromScope(scopeObj, envName, text, outCrons) {
  if (!scopeObj || typeof scopeObj !== 'object') return;
  const crons = scopeObj.triggers && Array.isArray(scopeObj.triggers.crons) ? scopeObj.triggers.crons : [];
  for (const c of crons) {
    const expr = String(c || '');
    outCrons.push({ env: envName, schedule: expr, line: findLine(text, expr) });
  }
}

function extractVarsFromScope(scopeObj, envName, text, outVars) {
  if (!scopeObj || typeof scopeObj !== 'object') return;
  if (scopeObj.vars && typeof scopeObj.vars === 'object' && !Array.isArray(scopeObj.vars)) {
    for (const [key, val] of Object.entries(scopeObj.vars)) {
      outVars.push({ env: envName, key, value: String(val == null ? '' : val), line: findLine(text, key) });
    }
  }
}

function parseWranglerConfig(input, fileName = 'wrangler.toml') {
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : String(input || '');
  const totalLines = text ? text.split(/\r?\n/).length : 0;
  const isJson = /\.jsonc?$/i.test(fileName);
  const format = isJson ? (fileName.toLowerCase().endsWith('.jsonc') ? 'wrangler.jsonc' : 'wrangler.json') : 'wrangler.toml';

  let data;
  if (isJson) {
    try {
      data = JSON.parse(stripJsonc(text));
    } catch (e) {
      throw new Error(`Invalid JSONC in ${fileName}: ${e.message}`);
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`${fileName} must contain a JSON object at the top level.`);
    }
  } else {
    data = parseToml(text);
  }

  const worker = {
    name: String(data.name || '(unnamed)'),
    main: String(data.main || '(unspecified)'),
    compatibilityDate: String(data.compatibility_date || ''),
    compatibilityFlags: Array.isArray(data.compatibility_flags) ? data.compatibility_flags.map(String) : [],
    workersDev: data.workers_dev === undefined ? null : !!data.workers_dev,
    hasObservability: !!(data.observability && (data.observability.enabled !== false)),
    hasLimits: !!(data.limits && (data.limits.cpu_ms || Object.keys(data.limits).length)),
    format,
  };

  const bindings = [];
  const routes = [];
  const crons = [];
  const vars = [];
  const environments = [];

  extractBindingsFromScope(data, 'default', text, bindings);
  extractRoutesFromScope(data, 'default', text, routes);
  extractCronsFromScope(data, 'default', text, crons);
  extractVarsFromScope(data, 'default', text, vars);

  if (data.env && typeof data.env === 'object' && !Array.isArray(data.env)) {
    for (const [envName, envObj] of Object.entries(data.env)) {
      if (!envObj || typeof envObj !== 'object') continue;
      environments.push({
        name: envName,
        workerName: String(envObj.name || `${worker.name}-${envName}`),
        workersDev: envObj.workers_dev === undefined ? worker.workersDev : !!envObj.workers_dev,
        line: findLine(text, `env.${envName}`) || findLine(text, `"${envName}"`),
      });
      extractBindingsFromScope(envObj, envName, text, bindings);
      extractRoutesFromScope(envObj, envName, text, routes);
      extractCronsFromScope(envObj, envName, text, crons);
      extractVarsFromScope(envObj, envName, text, vars);
    }
  }

  // Static findings
  const findings = [];
  const addFinding = (severity, category, rule, line, target, message) => {
    findings.push({ severity, category, rule, line: line || 1, target, message });
  };

  // 1. Plaintext secrets in [vars]
  for (const v of vars) {
    if (SECRET_KEY_RE.test(v.key) && v.value && !SAFE_PLACEHOLDER_RE.test(v.value)) {
      addFinding(
        'error',
        'vars',
        'plaintext-var-secret',
        v.line,
        `${v.env}.vars.${v.key}`,
        `Plaintext secret "${v.key}" in [${v.env === 'default' ? 'vars' : `env.${v.env}.vars`}]. Store secrets with \`wrangler secret put\` instead of committing them.`,
      );
    }
  }

  // 2. Stale or missing compatibility_date (older than 365 days relative to 2026-11-27 or < 2025-01-01)
  if (!worker.compatibilityDate) {
    addFinding(
      'warning',
      'runtime',
      'missing-compatibility-date',
      1,
      'compatibility_date',
      'Missing compatibility_date. Pin a recent YYYY-MM-DD compatibility_date for deterministic Workers runtime behavior.',
    );
  } else {
    const parsedDate = Date.parse(worker.compatibilityDate);
    const cutoff = Date.parse('2025-01-01');
    if (!Number.isNaN(parsedDate) && parsedDate < cutoff) {
      addFinding(
        'warning',
        'runtime',
        'stale-compatibility-date',
        findLine(text, 'compatibility_date'),
        'compatibility_date',
        `compatibility_date "${worker.compatibilityDate}" is over a year old. Review newer Workers runtime fixes and update when tested.`,
      );
    }
  }

  // 3. workers_dev = true alongside custom routes
  const prodRoutes = routes.filter((r) => r.env === 'default' || /prod/i.test(r.env));
  if (prodRoutes.length > 0 && worker.workersDev === true) {
    addFinding(
      'warning',
      'routes',
      'workers-dev-with-custom-routes',
      findLine(text, 'workers_dev'),
      'workers_dev',
      'workers_dev = true is enabled alongside custom production routes, exposing a secondary *.workers.dev URL.',
    );
  }

  // 4. Missing observability or limits
  if (!worker.hasObservability || !worker.hasLimits) {
    const missing = [];
    if (!worker.hasObservability) missing.push('observability');
    if (!worker.hasLimits) missing.push('limits');
    addFinding(
      'warning',
      'runtime',
      'missing-observability-limits',
      1,
      missing.join(', '),
      `Missing ${missing.join(' and ')} section(s). Adding [observability] and [limits] improves production visibility and protects against runaway CPU.`,
    );
  }

  // 5. Duplicate binding names in the same scope
  const seenByScope = new Map();
  for (const b of bindings) {
    if (b.type === 'Queue Consumer') continue;
    const key = `${b.env}::${b.name}`;
    if (seenByScope.has(key)) {
      addFinding(
        'error',
        'binding',
        'duplicate-binding-name',
        b.line,
        `${b.env}.${b.name}`,
        `Duplicate binding name "${b.name}" in scope "${b.env}" (conflicts with ${seenByScope.get(key)}).`,
      );
    } else {
      seenByScope.set(key, b.type);
    }
  }

  // Build table rows
  const rows = [];
  let idx = 0;
  const pushRow = (r) => {
    idx += 1;
    const rowFindings = findings.filter((f) => f.target === r.matchTarget || (r.extraTargets && r.extraTargets.includes(f.target)));
    const errorCount = rowFindings.filter((f) => f.severity === 'error').length;
    const warningCount = rowFindings.filter((f) => f.severity === 'warning').length;
    rows.push({
      index: idx,
      line: r.line || 1,
      kind: r.kind,
      section: r.section,
      name: r.name,
      signature: r.signature,
      badge: r.badge || '',
      risk: errorCount ? `${errorCount} error(s)` : (warningCount ? `${warningCount} warning(s)` : 'OK'),
      errorCount,
      warningCount,
      raw: r.raw || '',
      attrs: r.attrs || [],
      findings: rowFindings,
    });
  };

  pushRow({
    line: 1,
    kind: 'runtime',
    section: 'worker',
    name: worker.name,
    signature: `main=${worker.main} compat=${worker.compatibilityDate || '(missing)'} workers_dev=${worker.workersDev === null ? '(default)' : worker.workersDev}`,
    badge: worker.format,
    matchTarget: 'compatibility_date',
    extraTargets: ['workers_dev', 'observability', 'limits', 'observability, limits'],
    raw: JSON.stringify(worker, null, 2),
    attrs: [
      { key: 'Worker Name', value: worker.name },
      { key: 'Main', value: worker.main },
      { key: 'Compatibility Date', value: worker.compatibilityDate || '(missing)' },
      { key: 'Compatibility Flags', value: worker.compatibilityFlags.join(', ') || '(none)' },
      { key: 'workers_dev', value: worker.workersDev === null ? '(default)' : String(worker.workersDev) },
      { key: 'Observability', value: worker.hasObservability ? 'enabled' : 'missing' },
      { key: 'Limits', value: worker.hasLimits ? 'configured' : 'missing' },
    ],
  });

  for (const b of bindings) {
    pushRow({
      line: b.line,
      kind: 'binding',
      section: b.env,
      name: b.name,
      signature: `${b.type}: ${b.target}${b.extra ? ` (${b.extra})` : ''}`,
      badge: `${b.type}${b.env !== 'default' ? ` · ${b.env}` : ''}`,
      matchTarget: `${b.env}.${b.name}`,
      raw: JSON.stringify(b),
      attrs: [
        { key: 'Binding Name', value: b.name },
        { key: 'Type', value: b.type },
        { key: 'Environment', value: b.env },
        { key: 'Target', value: b.target },
        { key: 'Details', value: b.extra || '-' },
      ],
    });
  }

  for (const r of routes) {
    pushRow({
      line: r.line,
      kind: 'route',
      section: r.env,
      name: r.pattern,
      signature: `${r.customDomain ? 'custom_domain' : 'route'}${r.zone ? ` · ${r.zone}` : ''}`,
      badge: r.env,
      matchTarget: r.pattern,
      raw: JSON.stringify(r),
      attrs: [
        { key: 'Pattern', value: r.pattern },
        { key: 'Environment', value: r.env },
        { key: 'Custom Domain', value: String(r.customDomain) },
        { key: 'Zone', value: r.zone || '(auto)' },
      ],
    });
  }

  for (const c of crons) {
    pushRow({
      line: c.line,
      kind: 'cron',
      section: c.env,
      name: c.schedule,
      signature: `triggers.crons (${c.env})`,
      badge: 'cron',
      matchTarget: c.schedule,
      raw: JSON.stringify(c),
      attrs: [
        { key: 'Cron Schedule', value: c.schedule },
        { key: 'Environment', value: c.env },
      ],
    });
  }

  for (const v of vars) {
    const isSec = SECRET_KEY_RE.test(v.key) && v.value && !SAFE_PLACEHOLDER_RE.test(v.value);
    const masked = isSec ? `${v.value.slice(0, 4)}*** (plaintext)` : v.value;
    pushRow({
      line: v.line,
      kind: 'var',
      section: `${v.env}.vars`,
      name: v.key,
      signature: masked,
      badge: v.env,
      matchTarget: `${v.env}.vars.${v.key}`,
      raw: `${v.key} = "${masked}"`,
      attrs: [
        { key: 'Environment', value: v.env },
        { key: 'Variable', value: v.key },
        { key: 'Value', value: masked },
      ],
    });
  }

  for (const env of environments) {
    pushRow({
      line: env.line,
      kind: 'env',
      section: 'environments',
      name: `env.${env.name}`,
      signature: `worker=${env.workerName} workers_dev=${env.workersDev === null ? '(default)' : env.workersDev}`,
      badge: 'env',
      matchTarget: `env.${env.name}`,
      raw: JSON.stringify(env),
      attrs: [
        { key: 'Environment', value: env.name },
        { key: 'Worker Name', value: env.workerName },
        { key: 'workers_dev', value: env.workersDev === null ? '(default)' : String(env.workersDev) },
      ],
    });
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    worker,
    totalLines,
    bindings,
    routes,
    crons,
    vars,
    environments,
    findings,
    rows,
    stats: {
      rowCount: rows.length,
      bindingCount: bindings.length,
      routeCount: routes.length,
      cronCount: crons.length,
      varCount: vars.length,
      envCount: environments.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function buildAuditMarkdown(entries) {
  const lines = [
    '# Cloudflare Wrangler Security, Bindings and Environment Audit',
    '',
    `Generated offline for ${entries.length} Wrangler configuration file(s).`,
    '',
  ];
  for (const { fileName, parsed } of entries) {
    const s = parsed.stats;
    lines.push(`## ${fileName}`);
    lines.push('');
    lines.push(`- Worker: \`${parsed.worker.name}\` | Main: \`${parsed.worker.main}\` | Format: \`${parsed.worker.format}\``);
    lines.push(`- Compatibility Date: \`${parsed.worker.compatibilityDate || '(missing)'}\` | \`workers_dev\`: \`${parsed.worker.workersDev === null ? '(default)' : parsed.worker.workersDev}\``);
    lines.push(`- Bindings: **${s.bindingCount}** | Routes: **${s.routeCount}** | Crons: **${s.cronCount}** | Vars: **${s.varCount}** | Envs: **${s.envCount}**`);
    lines.push(`- Static Findings: **${s.findingErrors} error(s)**, **${s.findingWarnings} warning(s)**`);
    lines.push('');
    if (parsed.findings.length) {
      lines.push('### Static Findings');
      lines.push('');
      lines.push('| Severity | Rule | Line | Target | Message |');
      lines.push('| --- | --- | ---: | --- | --- |');
      for (const f of parsed.findings) {
        lines.push(`| ${f.severity.toUpperCase()} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message.replace(/\|/g, '\\|')} |`);
      }
      lines.push('');
    } else {
      lines.push('No static security or configuration findings.');
      lines.push('');
    }
  }
  return lines.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const lines = [
    `# Wrangler Config Diff: ${leftName} vs ${rightName}`,
    '',
    '## Summary',
    '',
    '| Metric | ' + leftName + ' | ' + rightName + ' |',
    '| --- | --- | --- |',
    `| Worker Name | \`${left.worker.name}\` | \`${right.worker.name}\` |`,
    `| Compatibility Date | \`${left.worker.compatibilityDate || '(missing)'}\` | \`${right.worker.compatibilityDate || '(missing)'}\` |`,
    `| Bindings | ${left.stats.bindingCount} | ${right.stats.bindingCount} |`,
    `| Routes | ${left.stats.routeCount} | ${right.stats.routeCount} |`,
    `| Crons | ${left.stats.cronCount} | ${right.stats.cronCount} |`,
    `| Environments | ${left.stats.envCount} | ${right.stats.envCount} |`,
    `| Static Findings | ${left.findings.length} | ${right.findings.length} |`,
    '',
  ];

  const diffSet = (title, aItems, bItems) => {
    const aSet = new Set(aItems);
    const bSet = new Set(bItems);
    const added = bItems.filter((x) => !aSet.has(x));
    const removed = aItems.filter((x) => !bSet.has(x));
    lines.push(`## ${title}`);
    lines.push('');
    if (!added.length && !removed.length) lines.push('No differences.');
    else {
      for (const x of added) lines.push(`- Added: \`${x}\``);
      for (const x of removed) lines.push(`- Removed: \`${x}\``);
    }
    lines.push('');
  };

  diffSet(
    'Binding Changes',
    left.bindings.map((b) => `${b.env}:${b.type}:${b.name}=${b.target}`),
    right.bindings.map((b) => `${b.env}:${b.type}:${b.name}=${b.target}`),
  );
  diffSet(
    'Route Changes',
    left.routes.map((r) => `${r.env}:${r.pattern}`),
    right.routes.map((r) => `${r.env}:${r.pattern}`),
  );
  diffSet(
    'Cron Changes',
    left.crons.map((c) => `${c.env}:${c.schedule}`),
    right.crons.map((c) => `${c.env}:${c.schedule}`),
  );
  diffSet(
    'Finding Changes',
    left.findings.map((f) => `${f.severity}:${f.rule}:${f.target}`),
    right.findings.map((f) => `${f.severity}:${f.rule}:${f.target}`),
  );
  return lines.join('\n');
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildBindingsCsv(parsed) {
  const out = ['Category,Scope,Name,Value,Status,Line'];
  for (const r of parsed.rows) {
    out.push([r.kind, r.section, r.name, r.signature, r.risk, r.line].map(csvCell).join(','));
  }
  return out.join('\n') + '\n';
}

function buildBindingsMarkdown(parsed, fileName) {
  const lines = [
    `# Cloudflare Wrangler Bindings, Routes and Crons Inventory: ${fileName}`,
    '',
    '## Bindings',
    '',
    '| Scope | Type | Binding | Target | Line |',
    '| --- | --- | --- | --- | ---: |',
  ];
  if (parsed.bindings.length) {
    for (const b of parsed.bindings) {
      lines.push(`| ${b.env} | ${b.type} | \`${b.name}\` | \`${b.target}\` | ${b.line} |`);
    }
  } else {
    lines.push('| - | - | (none) | - | - |');
  }
  lines.push('', '## Routes & Custom Domains', '', '| Scope | Pattern | Custom Domain | Zone | Line |', '| --- | --- | --- | --- | ---: |');
  if (parsed.routes.length) {
    for (const r of parsed.routes) {
      lines.push(`| ${r.env} | \`${r.pattern}\` | ${r.customDomain ? 'yes' : 'no'} | ${r.zone || '-'} | ${r.line} |`);
    }
  } else {
    lines.push('| - | (none) | - | - | - |');
  }
  lines.push('', '## Cron Triggers', '', '| Scope | Schedule | Line |', '| --- | --- | ---: |');
  if (parsed.crons.length) {
    for (const c of parsed.crons) {
      lines.push(`| ${c.env} | \`${c.schedule}\` | ${c.line} |`);
    }
  } else {
    lines.push('| - | (none) | - |');
  }
  lines.push('');
  return lines.join('\n');
}

module.exports = {
  parseWranglerConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildBindingsCsv,
  buildBindingsMarkdown,
};
