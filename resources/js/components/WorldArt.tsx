import { useId } from 'react';
import { CloudOff, TimerReset, Snowflake } from 'lucide-react';

type Color = [string, string, string];
const stone: Color = ['#fffdf1', '#e9e2ca', '#c6bfa8'],
    dark: Color = ['#486966', '#305454', '#1d393f'],
    green: Color = ['#62cfa0', '#24aa78', '#16876a'],
    clay: Color = ['#ff9766', '#ed7040', '#bf4e31'],
    blue: Color = ['#7bc0ee', '#439ada', '#2d6b9e'],
    gold: Color = ['#ffdc78', '#f4b743', '#ce8428'],
    glass: Color = ['#b4e6ec', '#81c2d1', '#518999'],
    grass: Color = ['#badd9d', '#8fbd7d', '#6ba063'];
function Box({
    x = 0,
    y = 0,
    z = 0,
    w,
    d,
    h,
    c,
}: {
    x?: number;
    y?: number;
    z?: number;
    w: number;
    d: number;
    h: number;
    c: Color;
}) {
    return (
        <g transform={`translate(${x - y} ${(x + y) / 2 - z})`}>
            <path fill={c[1]} d={`M${-d} ${d / 2}l${w} ${w / 2}v${-h}l${-w} ${-w / 2}Z`} />
            <path fill={c[2]} d={`M${w} ${w / 2}l${-d} ${d / 2}v${-h}l${d} ${-d / 2}Z`} />
            <path fill={c[0]} d={`M0 ${-h}l${w} ${w / 2}l${-d} ${d / 2}l${-w} ${-w / 2}Z`} />
        </g>
    );
}
function Tree({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
    return (
        <g transform={`translate(${x - y} ${(x + y) / 2}) scale(${s})`}>
            <ellipse cx="3" cy="1" rx="9" ry="3.5" fill="#35594f" opacity=".15" />
            <Box x={-1} y={-1} w={2} d={2} h={11} c={dark} />
            <Box x={-5} y={-5} z={8} w={10} d={10} h={12} c={green} />
            <Box x={-3} y={-3} z={20} w={6} d={6} h={6} c={green} />
        </g>
    );
}
function Package({ x, y, z = 0 }: { x: number; y: number; z?: number }) {
    return (
        <>
            <Box x={x} y={y} z={z} w={15} d={15} h={14} c={gold} />
            <Box x={x + 6} y={y} z={z + 14} w={3} d={15} h={0.5} c={stone} />
            <Box x={x + 2} y={y + 15} z={z + 4} w={5} d={0.2} h={3} c={stone} />
        </>
    );
}
const seq = (n: number) => Array.from({ length: n }, (_, i) => i);
function Bank() {
    return (
        <>
            <Box x={9} y={10} w={62} d={54} h={3} c={stone} />
            <Box x={11} y={10} z={3} w={58} d={49} h={3} c={stone} />
            <Box x={15} y={11} z={6} w={50} d={35} h={31} c={dark} />
            <Box x={34} y={46} z={6} w={12} d={1} h={21} c={glass} />
            {seq(4).map((i) => (
                <Box key={i} x={65} y={14 + i * 8} z={12} w={1} d={4} h={19} c={glass} />
            ))}
            {[14, 24, 32, 44, 52, 62].map((i) => (
                <g key={i}>
                    <Box x={i - 1} y={49} z={6} w={6} d={6} h={3} c={stone} />
                    <Box x={i} y={50} z={9} w={4} d={4} h={24} c={stone} />
                    <Box x={i - 1} y={49} z={33} w={6} d={6} h={3} c={stone} />
                </g>
            ))}
            <Box x={10} y={9} z={36} w={60} d={50} h={4} c={stone} />
            <Box x={9} y={8} z={40} w={62} d={52} h={2} c={dark} />
            <path d="M-51-7.5 11 23.5 11 19  -20 -12 -51 -12Z" fill="#f5f1db" />
            <path d="M-51-12 -20-12 32-38 -1-37Z" fill="#52bf94" />
            <path d="M-20-12 11 19 63-7 32-38Z" fill="#228b72" />
            <path d="M-51-12 -20-12 11 19" fill="none" stroke="#143f40" strokeWidth="2" />
            <circle cx="-20" cy="-2.5" r="4" fill="#d39d3c" />
        </>
    );
}
function Building({ color, levels }: { color: Color; levels: number }) {
    return (
        <>
            <Box x={12} y={12} w={53} d={43} h={levels * 15} c={stone} />
            {seq(levels).map((i) => (
                <g key={i}>
                    <Box x={12} y={12} z={i * 15 + 2} w={53.5} d={43.5} h={10} c={dark} />
                    {seq(6).map((j) => (
                        <Box key={j} x={15 + j * 8} y={55.5} z={i * 15 + 3} w={6} d={0.3} h={8} c={glass} />
                    ))}
                    {seq(5).map((j) => (
                        <Box key={j} y={14 + j * 8} x={65.5} z={i * 15 + 3} w={0.3} d={6} h={8} c={glass} />
                    ))}
                </g>
            ))}
            <Box x={11} y={11} z={levels * 15} w={55} d={45} h={4} c={color} />
            <Box x={20} y={18} z={levels * 15 + 4} w={18} d={12} h={6} c={stone} />
            <Box x={21} y={19} z={levels * 15 + 10} w={16} d={10} h={0.5} c={dark} />
            <Box x={34} y={53} w={10} d={6} h={13} c={dark} />
            <Box x={30} y={54} z={13} w={18} d={8} h={2} c={color} />
        </>
    );
}
function Store() {
    return (
        <>
            <Box x={9} y={8} w={53} d={42} h={30} c={stone} />
            <Box x={12} y={50} w={46} d={1} h={19} c={dark} />
            <Box x={15} y={51} z={3} w={24} d={0.5} h={13} c={glass} />
            <Box x={43} y={51} w={11} d={0.5} h={17} c={glass} />
            <Box x={8} y={7} z={30} w={55} d={44} h={3} c={clay} />
            {seq(9).map((i) => (
                <Box key={i} x={9 + i * 6} y={50} z={19} w={6} d={9} h={6} c={i % 2 ? stone : clay} />
            ))}
            <Box x={20} y={18} z={33} w={32} d={18} h={2} c={stone} />
            <Box x={25} y={22} z={35} w={22} d={9} h={1} c={glass} />
            <Package x={52} y={57} />
        </>
    );
}
function ServerRoom() {
    return (
        <>
            <Box x={10} y={8} w={57} d={48} h={4} c={stone} />
            {[14, 32, 50].map((x, i) => (
                <g key={x}>
                    <Box x={x} y={11} z={4} w={14} d={35} h={41} c={dark} />
                    {seq(5).map((j) => (
                        <g key={j}>
                            <Box x={x + 1} y={46} z={6 + 7 * j} w={12} d={1} h={5} c={glass} />
                            <Box
                                x={x + 9}
                                y={47}
                                z={7 + 7 * j}
                                w={2}
                                d={0.2}
                                h={2}
                                c={(i + j) % 3 === 0 ? gold : green}
                            />
                        </g>
                    ))}
                    <Box x={x} y={11} z={45} w={14} d={35} h={2} c={blue} />
                    {seq(4).map((j) => (
                        <Box key={j} x={x + 2} y={15 + j * 4} z={47} w={10} d={2} h={0.2} c={dark} />
                    ))}
                </g>
            ))}
        </>
    );
}
export function WorldArt({ name, mini = false }: { name: string; mini?: boolean }) {
    const id = useId();
    const text = name.toLowerCase();
    const symbol =
        text === 'timeout'
            ? { Icon: TimerReset, bg: '#f9e9d6', color: '#a9580c' }
            : text === 'unavailable'
              ? { Icon: CloudOff, bg: '#f7dfdc', color: '#b33d32' }
              : text === 'review'
                ? { Icon: Snowflake, bg: '#dbeaf8', color: '#21669a' }
                : null;
    const type = /provision|saas|workspace/.test(text)
        ? 'server'
        : /invent|stock/.test(text)
          ? 'stock'
          : /return|commerce|order/.test(text)
            ? 'shop'
            : /support|ticket/.test(text)
              ? 'support'
              : /calendar|schedul/.test(text)
                ? 'calendar'
                : /bank|timeout|review|unavailable|frozen/.test(text)
                  ? 'bank'
                  : 'product';
    const bg =
        symbol?.bg ??
        {
            server: '#dfe8ee',
            stock: '#f7ebcf',
            shop: '#f8e5d7',
            calendar: '#e7e9d5',
            bank: '#d9eee6',
            support: '#dfedf7',
            product: '#e2e9e6',
        }[type];
    return (
        <svg
            aria-hidden="true"
            className="art"
            viewBox={mini ? '70 5 180 153' : '0 0 320 156'}
            style={{ background: bg }}
            preserveAspectRatio="xMidYMid meet"
        >
            <defs>
                <pattern id={id} width="48" height="24" patternUnits="userSpaceOnUse">
                    <path
                        d="M0 12 24 0 48 12 24 24Z"
                        stroke="#244941"
                        strokeOpacity=".09"
                        fill="none"
                        strokeWidth=".7"
                    />
                </pattern>
            </defs>
            <rect x="-160" y="-80" width="640" height="320" fill={`url(#${id})`} />
            <g className="island" transform="translate(160 47)">
                <path d="M-88 58 0 14 88 58 0 102Z" fill="#142d20" opacity=".1" />
                <Box x={-4} y={-4} z={-11} w={88} d={88} h={10} c={dark} />
                <Box x={-4} y={-4} z={-4} w={88} d={88} h={4} c={stone} />
                <Box x={-2} y={0} w={10} d={73} h={0.5} c={grass} />
                <Box x={72} y={0} w={10} d={72} h={0.5} c={grass} />
                <Tree x={3} y={21} />
                <Tree x={4} y={45} s={1.3} />
                {type === 'bank' ? (
                    <Bank />
                ) : type === 'shop' ? (
                    <Store />
                ) : type === 'server' ? (
                    <ServerRoom />
                ) : type === 'stock' ? (
                    <>
                        <Box x={13} y={10} w={48} d={45} h={3} c={dark} />
                        {[12, 29].map((x) => (
                            <g key={x}>
                                <Package x={x + 4} y={13} z={3} />
                                <Package x={x + 4} y={13} z={17} />
                                <Package x={x + 4} y={31} z={3} />
                                <Package x={x + 4} y={31} z={17} />
                            </g>
                        ))}
                        <Package x={31} y={31} z={31} />
                        <Package x={49} y={18} z={3} />
                        <Package x={48} y={44} />
                        <Package x={28} y={55} />
                    </>
                ) : (
                    <Building
                        color={type === 'calendar' ? gold : type === 'support' ? blue : green}
                        levels={type === 'calendar' ? 2 : 3}
                    />
                )}
                <Tree x={76} y={18} />
                <Tree x={76} y={33} s={0.72} />
                <Tree x={6} y={65} s={0.83} />
                <Tree x={76} y={61} s={1.1} />
                <Box x={0} y={73} z={0.1} w={80} d={9} h={0.5} c={dark} />
                {seq(8).map((i) => (
                    <Box key={i} x={i * 10 + 2} y={77} z={0.6} w={5} d={0.65} h={0.1} c={stone} />
                ))}
                <Box x={15} y={74} z={1} w={12} d={5} h={3} c={clay} />
                <Box x={18} y={74} z={4} w={6} d={5} h={2} c={glass} />
            </g>
            {symbol && !mini && (
                <g transform="translate(214 18)">
                    <path fill="#15322f" opacity=".12" d="M0 5h35v34H17l-8 8v-8H0z" />
                    <path fill="#fff" d="M0 0h35v34H17l-8 8v-8H0z" />
                    <symbol.Icon x={7} y={6} width={21} height={21} color={symbol.color} />
                </g>
            )}
        </svg>
    );
}
