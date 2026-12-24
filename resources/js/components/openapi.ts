import { parseDocument } from 'yaml';
import type { Binding, Config, Fields, FieldType, Rule, Scalar, Scenario } from '../types/worlds';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const safe = (s: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(s) && !['__proto__', 'constructor', 'prototype'].includes(s);
const secret = /password|secret|token|authorization|credential|api[_-]?key|private[_-]?key|cookie|card[_-]?number/i;
const typename = (s: Scalar): FieldType =>
    typeof s === 'number' ? 'integer' : typeof s === 'boolean' ? 'boolean' : 'string';
const slug = (s: string) => s.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60);
const transitions = new Map(
    Object.entries({
        approve: 'approved',
        cancel: 'cancelled',
        reject: 'rejected',
        refund: 'refunded',
        close: 'closed',
        resolve: 'resolved',
        ship: 'shipped',
        publish: 'published',
        activate: 'active',
        deactivate: 'inactive',
        complete: 'completed',
        archive: 'archived',
        pay: 'paid',
        submit: 'submitted',
        reopen: 'open',
        confirm: 'confirmed',
    }),
);

function encodedType(s: Obj) {
    const kind = list(s.type).find((x) => x !== 'null') ?? s.type;
    const nullable = s.nullable === true || list(s.type).includes('null');
    if (typeof kind !== 'string' || !['array', 'number', 'integer', 'string', 'boolean', 'object'].includes(kind))
        return;
    if (kind === 'array' || kind === 'number' || nullable) return kind + (nullable ? '?' : '');
}
function sample(key: string, s: Obj, i: number, seed: number): Scalar | undefined {
    const encoding = encodedType(s);
    if (encoding) {
        const type = encoding.replace('?', '');
        if (encoding.endsWith('?') && i === 2) return 'null';
        if (type === 'array') return '[]';
        if (type === 'object') return '{}';
        const value = sample(key, { ...s, nullable: false, type: type === 'number' ? 'integer' : type }, i, seed);
        return value === undefined ? undefined : JSON.stringify(value);
    }
    const n = (i + seed) % 3;
    const choices = list(s.enum).filter(
        (v): v is Scalar =>
            typeof v === 'boolean' || Number.isSafeInteger(v) || (typeof v === 'string' && /^[\w .-]{1,50}$/.test(v)),
    );
    if (choices.length && choices.every((v) => typeof v === typeof choices[0])) return choices[i % choices.length];
    const type = list(s.type).find((v) => v !== 'null') ?? s.type;
    if (type === 'boolean') return n === 1;
    if (type === 'integer' || type === 'number') {
        const low = typeof s.minimum === 'number' ? Math.ceil(s.minimum) : 0;
        const high = typeof s.maximum === 'number' ? Math.floor(s.maximum) : Number.MAX_SAFE_INTEGER;
        const number = Math.min(
            high,
            Math.max(low, /price|amount|total|cents/i.test(key) ? [1299, 3400, 8500][n] : i + 1),
        );
        return Number.isSafeInteger(number) && number >= low ? number : undefined;
    }
    if (type !== 'string' && !s.format) return;
    if (s.format === 'email' || /email/i.test(key)) return ['maya', 'omar', 'ravi'][n] + '@example.test';
    if (s.format === 'uuid') return '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0');
    if (s.format === 'date-time') return '2026-01-0' + (i + 1) + 'T09:00:00Z';
    if (s.format === 'date') return '2026-01-0' + (i + 1);
    if (/status|state/i.test(key)) return ['pending', 'active', 'completed'][i];
    if (/_id$/i.test(key)) return key.slice(0, -3) + '_0' + (i + 1);
    if (/name|owner|customer/i.test(key)) return ['Maya Rao', 'Omar Ali', 'Ravi Sen'][n];
    if (/title|subject/i.test(key)) return ['Invoice correction', 'Address change', 'Renewal request'][n];
    if (/currency/i.test(key)) return 'USD';
    if (/phone/i.test(key)) return '+1202555010' + n;
    return key.replaceAll('_', ' ') + ' ' + (i + 1);
}

export function importOpenApi(source: string, seed = 42) {
    if (new TextEncoder().encode(source).length > 2_000_000) throw Error('Choose a spec under 2 MB.');
    const parsed = parseDocument(source, { schema: 'core', uniqueKeys: true, prettyErrors: false });
    if (parsed.errors.length || parsed.warnings.length)
        throw Error('Check the JSON or YAML syntax and remove custom tags.');
    const root = obj(parsed.toJS({ maxAliasCount: 0 }));
    if (!/^3\.[01]\./.test(String(root.openapi))) throw Error('Choose an OpenAPI 3.0 or 3.1 document.');
    const notes = new Set<string>();
    const mappings: string[] = [];
    let budget = 30000;
    function resolve(value: unknown, depth = 0): Obj {
        if (--budget < 0) throw Error('Too many schema references. Import a smaller group of paths.');
        const v = obj(value);
        if (depth > 12) {
            notes.add('Skipped recursive or deeply nested references.');
            return {};
        }
        if (typeof v.$ref === 'string') {
            if (!v.$ref.startsWith('#/')) {
                notes.add('Skipped external references. Bundle the spec first.');
                return {};
            }
            let target: unknown = root;
            for (const part of v.$ref.slice(2).split('/')) {
                const key = part.replaceAll('~1', '/').replaceAll('~0', '~');
                if (!Object.hasOwn(obj(target), key)) {
                    notes.add('Unresolved local reference.');
                    return {};
                }
                target = obj(target)[key];
            }
            return resolve(target, depth + 1);
        }
        if (Array.isArray(v.allOf)) {
            const properties: Obj = Object.create(null);
            for (const part of v.allOf) Object.assign(properties, obj(resolve(part, depth + 1).properties));
            return { ...v, properties: Object.assign(properties, obj(v.properties)) };
        }
        return v;
    }
    const routes: Binding[] = [];
    function fields(content: unknown, response = false) {
        const media = Object.entries(obj(content)).find(([k]) => /[/+]json($|;)/i.test(k));
        let node = resolve(obj(media?.[1]).schema);
        const envelope = obj(node.properties);
        const wrapped = envelope.data ?? envelope.results ?? envelope.items;
        const wrapper =
            response && !envelope.id && wrapped && (resolve(wrapped).items || resolve(wrapped).properties)
                ? Object.keys(envelope).find((k) => envelope[k] === wrapped)
                : undefined;
        const pagination =
            wrapper && envelope.total && envelope.next_cursor
                ? { total: 'total', next_cursor: 'next_cursor' }
                : undefined;
        if (wrapper) node = resolve(wrapped);
        if (node.items) node = resolve(node.items);
        const out: Record<string, Obj> = Object.create(null);
        const wire: Record<string, string> = Object.create(null);
        const required: string[] = [];
        function visit(schema: Obj, prefix = '', mandatory = true) {
            for (const [prop, raw] of Object.entries(obj(schema.properties))) {
                if (!safe(prop) || secret.test(prop)) {
                    notes.add('Skipped sensitive or unsafe fields.');
                    continue;
                }
                const path = prefix + prop;
                const key = path.replaceAll('.', '__');
                const needed = mandatory && list(schema.required).includes(prop);
                const field = resolve(raw);
                if (field.writeOnly || field.format === 'password' || (!response && field.readOnly)) continue;
                if (field.properties && !encodedType(field) && path.split('.').length < 6) {
                    visit(field, path + '.', needed);
                    continue;
                }
                if (key === 'id') {
                    wire[path] = key;
                    if (needed) required.push(path);
                    continue;
                }
                if (
                    !safe(key) ||
                    secret.test(key) ||
                    field.writeOnly ||
                    field.format === 'password' ||
                    sample(key, field, 0, seed) === undefined
                ) {
                    notes.add('Skipped nested, sensitive or unsupported fields. IDs use synthetic record keys.');
                    continue;
                }
                if (encodedType(field))
                    notes.add(
                        'Arrays, nullable values and decimals use JSON text in native records and typed values on the original API.',
                    );
                if (
                    field.pattern ||
                    field.minLength ||
                    field.maxLength ||
                    field.enum ||
                    field.minimum !== undefined ||
                    field.maximum !== undefined
                )
                    notes.add(
                        'Review constraints. Schema bounds and enums guide examples but are not enforced on every write.',
                    );
                if (Object.keys(out).length < 32) {
                    out[key] = field;
                    wire[path] = key;
                    if (needed) required.push(path);
                } else notes.add('Trimmed collections to 32 fields.');
            }
        }
        visit(node);
        return {
            out,
            wire,
            required,
            wrapper,
            pagination,
            integerId: resolve(obj(node.properties).id).type === 'integer',
        };
    }
    type Op = {
        path: string;
        method: string;
        name: string;
        verb: string;
        body: Record<string, Obj>;
        parents: Record<string, string>;
        single: boolean;
        request: ReturnType<typeof fields>;
        result: ReturnType<typeof fields>;
        status: number;
    };
    const groups = new Map<string, { props: Record<string, Obj>; ops: Op[]; integerId: boolean }>();
    for (const [path, item] of Object.entries(obj(root.paths))) {
        if (
            !path.startsWith('/') ||
            path.length > 512 ||
            path
                .slice(1)
                .split('/')
                .some((p) => !/^([a-zA-Z0-9_.-]{1,128}|\{[a-zA-Z0-9_-]{1,64}\})$/.test(p) || p === '.' || p === '..')
        ) {
            notes.add('Skipped unsupported paths.');
            continue;
        }
        const parts = path.split('/').filter(Boolean);
        const last = parts.at(-1)!;
        const transition = parts.at(-2)?.startsWith('{') && transitions.has(last.toLowerCase());
        const single = last.startsWith('{') || !!transition;
        const index = parts.length - (transition ? 3 : single ? 2 : 1);
        const resource = slug(parts[index] ?? '');
        const parents: Record<string, string> = Object.create(null);
        for (let i = 1; i < index; i++)
            if (parts[i].startsWith('{')) {
                const name = parts[i].slice(1, -1);
                parents[name] = slug(parts[i - 1].replace(/s$/, '') + '_id');
            }
        if (Object.keys(parents).length !== parts.filter((p) => p.startsWith('{')).length - Number(single)) {
            notes.add('Skipped ambiguous path ' + path);
            continue;
        }
        if (!safe(resource) || secret.test(resource)) {
            notes.add('Skipped unsafe resource names.');
            continue;
        }
        for (const [method, raw] of Object.entries(resolve(item))) {
            if (!['get', 'put', 'post', 'patch', 'delete'].includes(method)) continue;
            const operation = obj(raw);
            const response = Object.entries(obj(operation.responses)).find(([code]) => code.startsWith('2'));
            const request = fields(resolve(operation.requestBody).content);
            const body = request.out;
            const result = fields(resolve(response?.[1]).content, true);
            const group = groups.get(resource) ?? { props: Object.create(null), ops: [] as Op[], integerId: false };
            group.integerId ||= result.integerId || request.integerId;
            Object.assign(group.props, body, result.out);
            for (const field of Object.values(parents)) group.props[field] = { type: 'string' };
            const verb = transition ? last.toLowerCase() : method;
            const name = slug(
                typeof operation.operationId === 'string' ? operation.operationId : verb + '_' + resource,
            );
            group.ops.push({
                parents,
                single,
                method,
                path,
                name,
                verb,
                body,
                request,
                result,
                status: Number(response?.[0]) || 200,
            });
            groups.set(resource, group);
        }
    }
    const collections: Record<string, Record<string, Fields>> = Object.create(null);
    const actions: Record<string, Rule> = Object.create(null);
    for (const [collection, { props, ops, integerId }] of groups) {
        if (Object.keys(collections).length >= 16) {
            notes.add('Skipped collections beyond the first 16.');
            break;
        }
        const columns = Object.keys(props).slice(0, 32);
        if (!columns.length) {
            notes.add('No flat JSON fields found for ' + collection + '.');
            continue;
        }
        if (Object.keys(props).length > 32) notes.add('Trimmed collections to 32 fields.');
        const records: Record<string, Fields> = {};
        for (let i = 0; i < 3; i++) {
            const row: Fields = {};
            for (const k of columns) {
                const value = sample(k, props[k], i, seed)!;
                const parent = k.slice(0, -3);
                const related = groups.has(parent) ? parent : parent + 's';
                row[k] =
                    k.endsWith('_id') &&
                    groups.has(related) &&
                    typeof value === 'string' &&
                    !props[k].format &&
                    !props[k].enum
                        ? related + '_0' + (i + 1)
                        : value;
            }
            records[integerId ? String(i + 1) : collection.slice(0, 60) + '_0' + (i + 1)] = row;
        }
        collections[collection] = records;
        const first = Object.values(records)[0];
        const state = ['status', 'state'].find((k) => typeof first[k] === 'string');
        for (const { parents, single, method, path, name, verb, body, request, result, status } of ops) {
            const binding: Binding = {
                integer_id: integerId,
                service: 'main',
                method: method.toUpperCase(),
                path,
                collection,
                status,
                list: method === 'get' && !single,
                parents,
                pagination: method === 'get' && !single ? result.pagination : undefined,
                wire_types: Object.fromEntries(
                    columns.filter((k) => encodedType(props[k])).map((k) => [k, encodedType(props[k])!]),
                ),

                output: Object.fromEntries(
                    Object.entries(result.wire).filter(([, k]) => columns.includes(k) || k === 'id'),
                ),
                envelope: result.wrapper,
                input: {},
                required: [],
                defaults: {},
                constraints: {},
            };
            const from = method.toUpperCase() + ' ' + path;
            if (method === 'get') {
                routes.push(binding);
                mappings.push(from + ' → read ' + collection);
                continue;
            }
            if (!safe(name) || secret.test(name) || Object.hasOwn(actions, name) || Object.keys(actions).length >= 48) {
                notes.add('Skipped duplicate, invalid or excess actions.');
                continue;
            }
            const create = method === 'post' && verb === 'post' && !single;
            if (!create && !single) {
                notes.add('Skipped unbound mutation ' + from);
                continue;
            }
            const target = transitions.get(verb);
            const inputs: Record<string, FieldType> = {};
            const changes: unknown[] = [];
            const guards: unknown[] = [];
            if (create) {
                for (const k of columns) inputs[k] = typename(first[k]);
                notes.add(
                    'Original API creates fill omitted fields with synthetic defaults. Native product actions require a new ID and a complete row.',
                );
            } else {
                for (const k of Object.keys(body)) {
                    if (!columns.includes(k) || props[k].readOnly || (target && k === state)) continue;
                    inputs[k] = typename(first[k]);
                    changes.push({ field: k, op: 'set', value: { input: k } });
                }
                if (state && target) {
                    const allowed = list(props[state].enum);
                    const next =
                        allowed.find(
                            (v) =>
                                typeof v === 'string' && v.toLowerCase().replace(/^canceled$/, 'cancelled') === target,
                        ) ?? target;
                    if (!allowed.length || allowed.includes(next)) {
                        guards.push({ left: { field: state }, op: 'ne', right: next, code: 'already_' + target });
                        changes.push({ field: state, op: 'set', value: next });
                    }
                }
                if (method === 'delete' && typeof first.deleted === 'boolean')
                    changes.push({ field: 'deleted', op: 'set', value: true });
                if (!changes.length) {
                    notes.add('No safe mutation inferred for ' + from + '. Add an action manually.');
                    continue;
                }
            }
            binding.action = name;
            for (const [wire, k] of Object.entries(request.wire)) {
                if (k !== 'id' && !Object.hasOwn(inputs, k)) continue;
                binding.input[wire] = k;
                if (request.required.includes(wire)) binding.required.push(wire);
                const spec = body[k];
                if (
                    spec &&
                    !encodedType(spec) &&
                    (spec.enum || spec.minimum !== undefined || spec.maximum !== undefined)
                ) {
                    binding.constraints[wire] = {
                        choices: list(spec.enum).filter(
                            (v) =>
                                typeof v === 'boolean' ||
                                Number.isSafeInteger(v) ||
                                (typeof v === 'string' && /^[\w .-]{1,50}$/.test(v)),
                        ),
                        minimum: Number.isSafeInteger(spec.minimum) ? spec.minimum : undefined,
                        maximum: Number.isSafeInteger(spec.maximum) ? spec.maximum : undefined,
                    };
                }
            }
            if (create) binding.defaults = { ...first };
            routes.push(binding);
            actions[name] = {
                collection,
                description: (create ? 'Create a record in ' : verb + ' a record in ') + collection,
                inputs,
                guards,
                changes,
                create,
            };
            mappings.push(from + ' → run_' + name);
        }
    }
    if (!Object.keys(collections).length)
        throw Error('No usable JSON record schemas found. Include a request or success response with scalar fields.');
    const base: Scenario = { version: 1, review_policy: 'allow', events: [], fault: null };
    const scenarios: Record<string, Scenario> = { Normal: base };
    if (Object.keys(actions).length) {
        Object.assign(scenarios, {
            'Lost response': { ...base, fault: 'timeout_after_commit' },
            'Temporary outage': { ...base, fault: 'unavailable_before_commit' },
        });
        const [action, rule] = Object.entries(actions).find(([, r]) => !r.create) ?? Object.entries(actions)[0];
        const rows = Object.entries(collections[rule.collection]);
        const targetRow =
            rows.find(([, row]) =>
                rule.guards?.every((g) => {
                    const guard = g as { left: { field: string }; right: Scalar };
                    return row[guard.left.field] !== guard.right;
                }),
            ) ?? rows[0];
        const other = rows.find(([id]) => id !== targetRow[0])![1];
        const inputs = Object.fromEntries(Object.keys(rule.inputs ?? {}).map((k) => [k, other[k]]));
        scenarios['Competing user'] = {
            ...base,
            events: [
                {
                    kind: 'run_action',
                    after_ms: 30000,
                    actor: 'other_user',
                    invocation: { action, record_id: rule.create ? 'new_record' : targetRow[0], inputs },
                },
            ],
        };
    } else notes.add('Read-only world. No write operations inferred.');
    const title = obj(root.info).title;
    const config: Config = {
        template: 'product.v1',
        name: typeof title === 'string' ? title.trim().slice(0, 100) || 'Imported API' : 'Imported API',
        seed,
        product: {
            collections,
            actions,
            twin: routes.length ? { routes, scenarios, assertions: [], version: '1.0.0' } : undefined,
        },
        script: base,
    };
    return { config, scenarios, mappings, notes: [...notes] };
}
