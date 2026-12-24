import { readFileSync, writeFileSync, copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path/posix';
import process from 'node:process';
import { Marked } from 'marked';
import { gfmHeadingId } from 'marked-gfm-heading-id';
import { island } from './island.mjs';
const dir = 'target/pages/';
mkdirSync(dir, { recursive: true });
const repo = process.env.GITHUB_REPOSITORY;
if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw Error('Invalid repository');
const github = repo ? 'https://github.com/' + repo : 'source.html';
const md = new Marked(gfmHeadingId());
const docs = {
    start: ['Quickstart', 'docs/getting-started.md'],
    worlds: ['Starter worlds', 'docs/worlds.md'],
    integrations: ['Framework guides', 'docs/integrations.md'],
    report: ['Test results', 'docs/report.md'],
    twins: ['Digital twins', 'DIGITAL-TWINS.md'],
    products: ['Product rules', 'examples/products/README.md'],
    matrix: ['Test runner', 'tests/frameworks/README.md'],
    hosting: ['Team hosting', 'docs/hosting.md'],
    contribute: ['Contributing', 'CONTRIBUTING.md'],
    roadmap: ['Roadmap', 'ROADMAP.md'],
    pages: ['GitHub Pages', 'docs/pages.md'],
    source: ['Project README', 'README.md'],
    license: ['License', 'LICENSE.md'],
    notices: ['Third-party notices', 'THIRD_PARTY_NOTICES.md'],
};
const copy = (src, dest) => {
    mkdirSync(dirname(dir + dest), { recursive: true });
    copyFileSync(src, dir + dest);
};
for (const font of ['geist', 'geist-mono']) {
    const root = 'node_modules/@fontsource-variable/' + font + '/';
    copy(root + 'files/' + font + '-latin-wght-normal.woff2', font + '.woff2');
    copy(root + 'LICENSE', font + '-license.txt');
}
for (const f of ['style.css', 'logo.svg', 'demo.js']) copy('site/' + f, f);
copy('target/wasm32-unknown-unknown/release/examples/playground.wasm', 'playground.wasm');
const read = (path) => readFileSync(path, 'utf8');
function resolveLinks(html, file) {
    return html.replace(/(href|src)="([^"]+)"/g, (original, attr, link) => {
        if (/^(https?:|#|mailto:)/.test(link)) return original;
        const [path, fragment] = link.split('#');
        const source = normalize(join(dirname(file), path));
        const page = Object.keys(docs).find((k) => docs[k][1] === source);
        let dest;
        if (page) dest = page + '.html';
        else if (
            /^(docs\/(images\/[\w-]+\.png|demo\.mp4)|public\/openapi\.json|examples\/[\w/.-]+\.(json|yaml|mjs|py)|tests\/[\w/.-]+\.(mjs|py|ts|php|json|sh)|\.github\/workflows\/ci\.yml|BENCHMARKS\.md|agentbench-simulation-spec\.md)$/.test(
                source,
            ) &&
            existsSync(source)
        ) {
            dest = 'files/' + source.replace('.github/', 'github/');
            copy(source, dest);
        } else throw Error('Unexpected documentation link ' + source);
        return attr + '="' + dest + (fragment ? '#' + fragment : '') + '"';
    });
}
function write(page, title, content) {
    writeFileSync(
        dir + page + '.html',
        `<!doctype html><html lang="en" data-type="software"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="page-type" content="software"><meta name="site-kind" content="software">
<meta name="description" content="Test AI agents against simulated APIs. Inject failures, check state and replay real workflows with an open-source Rust simulator.">
<title>${title} · AgentBench</title><link rel="icon" href="logo.svg"><link rel="stylesheet" href="style.css">
</head><body><header class="nav"><nav class="wrap"><a class="brand" href="index.html"><img alt="" src="logo.svg">AgentBench</a>
<a href="start.html">Docs</a><a href="worlds.html">Worlds</a><a href="integrations.html">Frameworks</a><a class="button" href="${github}">${repo ? 'GitHub ↗' : 'README ↗'}</a>
</nav></header>${content}<footer class="closing"><div class="wrap"><a href="index.html">AgentBench</a><a href="license.html">License</a><a href="roadmap.html">Roadmap</a><a href="contribute.html">Contribute</a></div></footer></body></html>`,
    );
}
write('index', 'A staging environment for AI agents', read('site/index.html').replace('{{island}}', island()));
for (const [page, [title, path]] of Object.entries(docs)) {
    const sidebar = Object.entries(docs)
        .map(
            ([key, [label]]) =>
                '<a ' + (key === page ? 'aria-current="page" ' : '') + 'href="' + key + '.html">' + label + '</a>',
        )
        .join('');
    const download = page === 'start' && repo ? '<p><a href="' + github + '">Get the source on GitHub ↗</a></p>' : '';
    const content = download + resolveLinks(md.parse(read(path)), path);
    write(
        page,
        title,
        '<main class="wrap docs"><aside>' + sidebar + '</aside><article>' + content + '</article></main>',
    );
}
