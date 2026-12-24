// Orthographic projection. Coordinates are in tiles, with z measured from the grass.
export function island() {
    const p = (x, y, z = 0) => [320 + (x - y) * 30, 138 + (x + y) * 15 - z * 32].join(',');
    const poly = (color, ...points) =>
        '<polygon fill="' + color + '" points="' + points.map((a) => p(...a)).join(' ') + '"/>';
    const ink = '#143d38',
        mint = ['#ddf8b0', '#9dd885', '#71bc90'],
        stone = ['#fffef3', '#e4ebe0', '#adcbc2'],
        dark = ['#467b70', '#22594e', '#143d38'],
        lime = ['#cbff60', '#aaed50', '#72c35e'];
    let svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 528" role="img" aria-label="Isometric simulated bank with a robot, a database and a network of paths" stroke="' +
        ink +
        '" stroke-width="1.5" stroke-linejoin="round">';
    function box(x, y, z, w, d, h, [a, b, c] = stone) {
        const X = x + w,
            Y = y + d,
            Z = z + h;
        svg +=
            poly(b, [x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]) +
            poly(c, [X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z]) +
            poly(a, [x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]);
    }
    function tree(x, y, h) {
        box(x - 0.08, y - 0.08, 0, 0.16, 0.16, 0.6, dark);
        for (let j = 0; j < 3; j++) {
            const r = 0.42 - j * 0.085,
                z = 0.32 + j * h * 0.24,
                t = [x, y, z + h * 0.58];
            svg +=
                poly(['#41b57a', '#53cc82', '#7fe18d'][j], [x - r, y + r, z], [x + r, y + r, z], t) +
                poly('#208467', [x + r, y + r, z], [x + r, y - r, z], t);
        }
    }
    function face(x, y, z, text, size) {
        svg +=
            '<text transform="translate(' +
            p(x, y, z) +
            ') skewY(26.565)" fill="' +
            ink +
            '" stroke="none" text-anchor="middle" font-family="monospace" font-size="' +
            size +
            '" font-weight="bold">' +
            text +
            '</text>';
    }
    box(0, 0, -1.1, 10, 10, 0.74, dark);
    box(0, 0, -0.36, 10, 10, 0.36, mint);
    svg += '<g stroke="#69ae82" stroke-width=".6">';
    for (let i = 1; i < 10; i++)
        svg += '<path d="M' + p(0, i) + 'L' + p(10, i) + 'M' + p(i, 0) + 'L' + p(i, 10) + '"/>';
    svg += '</g>';
    for (const [x, y] of [
        [1, 6],
        [2, 6],
        [3, 6],
        [4, 6],
        [5, 6],
        [6, 6],
        [7, 6],
        [8, 6],
        [8, 5],
        [8, 4],
        [8, 3],
        [8, 2],
        [6, 7],
        [6, 8],
        [6, 9],
        [7, 2],
        [6, 2],
        [2, 7],
        [2, 8],
    ]) {
        box(x + 0.02, y + 0.02, 0, 0.96, 0.96, 0.04, stone);
    }
    for (const [x, y, h] of [
        [0.75, 1, 2],
        [2, 0.8, 2.5],
        [0.65, 2.5, 1.5],
        [6, 0.6, 1.6],
        [7.2, 0.7, 2.3],
        [8.5, 0.8, 1.45],
        [0.65, 5, 1.7],
    ])
        tree(x, y, h);
    // Bank steps, portico, paired roof slopes
    for (let i = 0; i < 3; i++) box(1 + i * 0.12, 1.5 + i * 0.1, i * 0.17, 4.9 - i * 0.24, 4.25 - i * 0.36, 0.17);
    box(1.5, 1.95, 0.51, 3.9, 2.35, 2.16);
    box(2.95, 4.31, 0.51, 1, 0.06, 1.65, dark);
    box(3.42, 4.38, 0.52, 0.04, 0.05, 1.6, mint);
    for (const x of [1.52, 2.45, 4.08, 5.01]) {
        box(x, 4.52, 0.51, 0.4, 0.42, 0.17);
        box(x + 0.06, 4.58, 0.68, 0.28, 0.3, 1.8);
        box(x, 4.52, 2.48, 0.4, 0.42, 0.19);
    }
    box(1.08, 1.55, 2.67, 4.74, 3.68, 0.55);
    face(3.45, 5.24, 2.8, 'B A N K', 14);
    box(0.96, 1.43, 3.22, 4.98, 3.92, 0.12, dark);
    svg += poly('#b8efda', [0.96, 5.35, 3.34], [3.45, 5.35, 4.64], [3.45, 1.43, 4.64], [0.96, 1.43, 3.34]);
    svg += poly('#529e92', [3.45, 5.35, 4.64], [5.94, 5.35, 3.34], [5.94, 1.43, 3.34], [3.45, 1.43, 4.64]);
    for (let y = 2; y < 5.3; y += 0.55) svg += '<path d="M' + p(3.45, y, 4.64) + 'L' + p(5.94, y, 3.34) + '"/>';
    svg += poly('#fffef3', [0.96, 5.35, 3.34], [5.94, 5.35, 3.34], [3.45, 5.35, 4.64]);
    svg += '<circle cx="263" cy="151" r="8" fill="#b5f858"/>';
    for (const [x, y, h] of [
        [0.7, 7.1, 2.3],
        [1.5, 8.7, 1.65],
        [3, 9.2, 1.12],
        [5.3, 8.7, 1.35],
        [9.3, 5.65, 1.55],
    ])
        tree(x, y, h);
    // Store
    for (let i = 0; i < 3; i++) {
        let cy = 255 - i * 25;
        svg +=
            '<path fill="' +
            ['#83c3ae', '#ace9cb', '#daffd6'][i] +
            '" d="M427 ' +
            cy +
            'a37 17 0 0 0 74 0v22a37 17 0 0 1-74 0Z"/><ellipse fill="#edffe4" cx="464" cy="' +
            cy +
            '" rx="37" ry="17"/><circle fill="' +
            ink +
            '" cx="484" cy="' +
            (cy + 24) +
            '" r="2"/>';
    }
    for (const i of [0, 1, 2]) {
        box(8, 7.65, 0.49 * i, 1.54, 1.54, 0.44, i === 2 ? lime : stone);
        box(8.2, 9.2, 0.49 * i + 0.13, 0.64, 0.04, 0.09, dark);
    }
    // Agent
    svg += '<g class="bot">';
    for (const x of [3.72, 4.34]) box(x, 6.45, 0.05, 0.39, 0.5, 0.29, dark);
    box(3.72, 6.28, 0.34, 1.04, 0.77, 0.8);
    for (const x of [3.45, 4.78]) box(x, 6.38, 0.44, 0.24, 0.5, 0.51, lime);
    box(3.44, 6, 1.14, 1.6, 1.27, 1.15);
    box(3.54, 7.28, 1.36, 1.34, 0.07, 0.68, dark);
    for (const x of [3.81, 4.42]) box(x, 7.36, 1.57, 0.13, 0.04, 0.26, lime);
    box(4.2, 6.55, 2.29, 0.06, 0.06, 0.44, dark);
    svg += '<circle cx="250" cy="212" r="6" fill="#bcff53"/></g>';
    for (const [x, y] of [
        [0.45, 6.35],
        [5.45, 7.4],
        [7.35, 9.38],
        [9.4, 4.5],
        [3.3, 8.3],
        [6.5, 4.5],
    ])
        box(x, y, 0, 0.22, 0.22, 0.25, lime);
    return svg + '</svg>';
}
