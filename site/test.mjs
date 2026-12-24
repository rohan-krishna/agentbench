import { chromium, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
const root = 'target/pages';
const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = root + '/' + path.slice('/agentbench/'.length);
    if (!path.startsWith('/agentbench/') || !existsSync(file)) return res.writeHead(404).end();
    res.setHeader(
        'Content-Type',
        {
            '.html': 'text/html; charset=utf-8',
            '.css': 'text/css',
            '.js': 'text/javascript',
            '.svg': 'image/svg+xml',
            '.wasm': 'application/wasm',
            '.png': 'image/png',
            '.woff2': 'font/woff2',
        }[extname(file)] || 'application/octet-stream',
    );
    res.end(readFileSync(file));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = 'http://127.0.0.1:' + server.address().port + '/agentbench/';
const browser = await chromium.launch({ channel: process.env.AGENTBENCH_CHROME ? 'chrome' : undefined });
try {
    const page = await browser.newPage({ reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => {
        if (r.status() >= 400) errors.push(r.url());
    });
    page.setDefaultTimeout(5000);
    const ids = new Set(),
        links = new Set();
    for (const file of readdirSync(root).filter((name) => name.endsWith('.html'))) {
        await page.goto(url + file);
        for (const id of await page.locator('[id]').evaluateAll((nodes) => nodes.map((n) => n.id)))
            ids.add(file + '#' + id);
        for (const link of await page.locator('a').evaluateAll((nodes) => nodes.map((n) => n.href)))
            if (link.startsWith(url)) links.add(link.slice(url.length));
        for (const width of [1440, 1024, 820, 768, 390, 320]) {
            await page.setViewportSize({ width, height: 900 });
            if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
                errors.push('overflow ' + file + ' ' + width);
            if (file === 'index.html') await page.screenshot({ path: 'target/site-' + width + '.png' });
        }
    }
    for (const link of links)
        if (!existsSync(root + '/' + link.split('#')[0]) || (link.includes('.html#') && !ids.has(link)))
            errors.push(link);
    await page.goto(url + 'index.html');
    const click = (id) => page.locator('#' + id).click();
    const check = async (status, count) => {
        await expect(page.locator('#steps summary').first()).toContainText(String(status));
        await expect(page.locator('#balances b').last()).toHaveText(String(count));
    };
    await click('send');
    await check(504, 1);
    await click('lookup');
    await check(200, 1);
    await click('same');
    await check(201, 1);
    await click('fresh');
    await check(201, 2);
    await click('reset');
    await page.selectOption('#scenario', { index: 1 });
    await click('send');
    await check(503, 0);
    await click('same');
    await check(201, 1);
    await click('reset');
    await page.selectOption('#scenario', { index: 2 });
    await page.selectOption('#amount', '250');
    await click('send');
    await check(201, 1);
    await expect(page.locator('#balances')).toContainText('9,750');
    if (process.argv.includes('--record')) {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(url + 'index.html');
        const video = spawn(
            'ffmpeg',
            [
                '-loglevel',
                'error',
                '-y',
                '-f',
                'image2pipe',
                '-framerate',
                '10',
                '-i',
                '-',
                '-pix_fmt',
                'yuv420p',
                '-vcodec',
                'libx264',
                '-movflags',
                '+faststart',
                'docs/demo.mp4',
            ],
            { stdio: ['pipe', 'ignore', 'inherit'] },
        );
        const done = once(video, 'exit');
        async function hold(seconds) {
            await wait(100);
            const png = await page.screenshot();
            for (let i = 0; i < seconds * 10; i++) if (!video.stdin.write(png)) await once(video.stdin, 'drain');
        }
        await page.addStyleTag({ content: '.recording{outline:4px solid #ef9324;outline-offset:4px}' });
        const focus = async (selector) => {
            await page
                .locator('.recording')
                .evaluateAll((nodes) => nodes.forEach((n) => n.classList.remove('recording')));
            await page.locator(selector).evaluate((n) => n.classList.add('recording'));
        };
        await focus('a[href="#playground"]');
        await hold(3);
        await page.locator('a[href="#playground"]').click();
        await focus('#send');
        await hold(3);
        for (const action of ['send', 'lookup', 'same', 'fresh']) {
            await focus('#' + action);
            await hold(1);
            await click(action);
            await focus('#steps summary:first-of-type >> nth=0');
            await hold(3);
        }
        video.stdin.end();
        expect((await done)[0]).toBe(0);
    }
    expect(errors).toEqual([]);
    console.log('Checked local links, responsive pages and all three simulation paths.');
} finally {
    await browser.close();
    server.close();
}
