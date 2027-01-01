import React from "react";
// Cross sections of a jumper in flight. Each ring is normal to the local limb axis.
type Ring = [number, number, number];
function Mesh({ rings, dim = false }: { rings: Ring[]; dim?: boolean }) {
  const grid = rings.flatMap(([x, y, r], i) => {
    const next = rings[i + 1] || rings[i],
      prev = rings[i - 1] || rings[i];
    const theta = Math.atan2(next[1] - prev[1], next[0] - prev[0]);
    return Array.from({ length: i === rings.length - 1 ? 1 : 4 }, (_, t) => {
      let k = t / 4,
        R = r * (1 - k) + next[2] * k;
      return Array.from({ length: 17 }, (_, n) => {
        let a = (n * Math.PI) / 16,
          b = R * Math.cos(a),
          d = R * Math.sin(a) * 0.27;
        return [
          x * (1 - k) + next[0] * k - Math.sin(theta) * b + Math.cos(theta) * d,
          y * (1 - k) + next[1] * k + Math.cos(theta) * b + Math.sin(theta) * d,
        ].join(",");
      });
    });
  });
  return (
    <g opacity={dim ? 0.62 : 1}>
      <polygon
        points={[
          ...grid.map((x) => x[0]),
          ...grid.map((x) => x[16]).reverse(),
        ].join(" ")}
        fill="#0c353c"
        stroke="#43bfb7"
      />
      {grid.map((row, i) => (
        <polyline
          key={i}
          points={row.join(" ")}
          fill="none"
          stroke="#62fbe4"
          strokeOpacity=".46"
          strokeWidth=".68"
        />
      ))}
      {grid[0].map((_, i) => (
        <polyline
          key={i}
          points={grid.map((row) => row[i]).join(" ")}
          fill="none"
          stroke="#60ffe2"
          strokeOpacity={i < 6 ? 0.68 : 0.33}
          strokeWidth=".9"
        />
      ))}
    </g>
  );
}
export default function Hero() {
  const joints = [
    [225, 246],
    [310, 191],
    [395, 170],
    [505, 211],
    [534, 301],
    [167, 291],
    [105, 303],
    [414, 241],
    [471, 267],
  ];
  return (
    <svg
      viewBox="0 0 660 460"
      className="hero"
      aria-label="背越式跳高网格示意图"
    >
      <defs>
        <pattern id="grid" width="36" height="36" patternUnits="userSpaceOnUse">
          <path d="M36 0H0V36" fill="none" stroke="#75babd" opacity=".12" />
        </pattern>
        <radialGradient id="fog">
          <stop stopColor="#115254" stopOpacity=".55" />
          <stop offset="1" stopColor="#0b151e" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="660" height="460" fill="url(#fog)" />
      <rect width="660" height="460" fill="url(#grid)" />
      <g stroke="#467479" opacity=".3">
        {Array.from({ length: 19 }, (_, i) => (
          <path key={i} d={`M${i * 42 - 50} 350 L${i * 94 - 520} 460`} />
        ))}
        {[350, 362, 380, 407, 444].map((y) => (
          <path key={y} d={`M0 ${y}H660`} />
        ))}
      </g>
      <path
        d="M60 339Q306 -14 615 318"
        stroke="#ffbe56"
        strokeWidth="1.8"
        fill="none"
        strokeDasharray="5 6"
      />
      <path d="M47 381V189 M604 391V210" stroke="#607789" strokeWidth="5" />
      <path d="M37 232L616 261" stroke="#87a1b1" strokeWidth="5" />
      <path d="M37 230L616 259" stroke="#d4e5ef" strokeWidth="1.5" />
      <Mesh
        dim
        rings={[
          [368, 166, 20],
          [410, 175, 25],
          [442, 196, 20],
          [463, 219, 14],
          [471, 245, 16],
          [467, 275, 10],
          [463, 298, 8],
          [481, 315, 9],
          [497, 318, 2],
        ]}
      />
      <Mesh
        dim
        rings={[
          [228, 239, 16],
          [269, 257, 15],
          [293, 275, 11],
          [318, 305, 10],
          [334, 320, 6],
          [357, 329, 3],
        ]}
      />
      <Mesh
        rings={[
          [157, 282, 2],
          [160, 267, 17],
          [177, 257, 23],
          [190, 254, 21],
          [203, 254, 12],
          [216, 250, 13],
        ]}
      />
      <Mesh
        rings={[
          [199, 267, 10],
          [214, 245, 26],
          [239, 221, 34],
          [261, 207, 33],
          [291, 192, 26],
          [322, 178, 23],
          [348, 171, 27],
          [375, 168, 34],
          [398, 170, 32],
          [414, 181, 21],
        ]}
      />
      <Mesh
        rings={[
          [386, 169, 24],
          [417, 172, 28],
          [449, 184, 25],
          [478, 199, 19],
          [503, 211, 15],
          [516, 233, 17],
          [524, 255, 16],
          [528, 277, 11],
          [534, 301, 8],
          [548, 307, 10],
          [572, 307, 8],
          [583, 310, 2],
        ]}
      />
      <Mesh
        rings={[
          [235, 237, 12],
          [220, 250, 17],
          [194, 271, 14],
          [167, 291, 10],
          [148, 298, 12],
          [125, 302, 8],
          [105, 303, 6],
          [88, 311, 8],
          [69, 318, 2],
        ]}
      />
      <polyline
        points="105,303 167,291 225,246 310,191 395,170 505,211 534,301"
        fill="none"
        stroke="#b6fff4"
        strokeWidth="2"
      />
      {joints.slice(0, 7).map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r="11" fill="#2cfad340" stroke="#36dfcb" />
          <circle cx={x} cy={y} r="4" fill="white" />
        </g>
      ))}
      <g fill="#ffc960">
        <circle cx="343" cy="164" r="16" opacity=".18" />
        <circle cx="343" cy="164" r="6" />
        <path d="M343 156V93H395" stroke="#ffc960" fill="none" />
        <text x="403" y="98" fontSize="14">
          质心轨迹
        </text>
      </g>
      <path d="M503 198L540 155H584" fill="none" stroke="#55ebdc" />
      <text x="548" y="147" fontSize="14" fill="#7afde7">
        膝关节
      </text>
    </svg>
  );
}
