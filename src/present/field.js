// Original cut-paper scenery and puppet head shared with the opening.
// Each player owns a seeded paper texture and draws at 1600 × 900.
export function drawField(canvas, rain) {
  const c = canvas.getContext('2d');
  let seed, paper;
  const ink = '#2B2622',
    pine = '#2E7D4F',
    ivory = '#FBF6EC',
    skin = '#ee965d';
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function at(x, y, a = 0, s = 1) {
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.scale(s, s);
  }
  function pop() {
    c.restore();
  }
  function shadow(n) {
    c.shadowColor = '#2b262240';
    c.shadowBlur = n ? 1 : 0;
    c.shadowOffsetX = Math.min(3, n);
    c.shadowOffsetY = Math.min(4, n);
  }
  function fill(k) {
    c.fillStyle = k;
    c.fill();
  }
  function poly(k, ...p) {
    c.beginPath();
    c.moveTo(p[0], p[1]);
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i],
        y = p[i + 1],
        u = p[(i + 2) % p.length],
        v = p[(i + 3) % p.length],
        n = Math.ceil(Math.hypot(u - x, v - y) / 8);
      for (let j = 1; j < n; j++)
        c.lineTo(x + ((u - x) * j) / n + rand() * 1.5 - 0.75, y + ((v - y) * j) / n + rand() * 1.5 - 0.75);
      c.lineTo(u, v);
    }
    c.closePath();
    fill(k);
  }
  function oval(k, x, y, w, h = w, a = 0) {
    c.beginPath();
    c.ellipse(x, y, w, h, a, 0, Math.PI * 2);
    fill(k);
  }
  function box(k, x, y, w, h, r = 0) {
    c.beginPath();
    c.roundRect(x, y, w, h, r);
    fill(k);
  }
  function line(k, w, ...p) {
    c.beginPath();
    c.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
    c.strokeStyle = k;
    c.lineWidth = w;
    c.stroke();
  }
  function leaf(x, y, a, s, k) {
    at(x, y, a, s);
    poly(k, 0, 0, -17, -27, -19, -58, -7, -83, 10, -97, 21, -63, 17, -35);
    line('#162d3444', 3, 0, -4, 3, -48);
    pop();
  }
  function sprout(x, y, s, a = 0) {
    at(x, y, a, s);
    line(pine, 7, 0, 5, 0, -55);
    leaf(0, -6, -0.98, 0.98, '#4E8A3A');
    leaf(0, -36, 0.81, 0.91, '#96b83e');
    leaf(0, -49, -0.37, 0.54, '#e5d455');
    pop();
  }
  function grain() {
    if (!paper) {
      seed = 821;
      paper = document.createElement('canvas');
      paper.width = 1600;
      paper.height = 900;
      let g = paper.getContext('2d'),
        d = g.createImageData(1600, 900);
      for (let i = 0; i < d.data.length; i += 4) {
        let v = (rand() + rand() - 1) * 115 + 127;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
        d.data[i + 3] = 255;
      }
      g.putImageData(d, 0, 0);
      for (let i = 0; i < 51000; i++) {
        g.strokeStyle = rand() > 0.5 ? '#fff4' : '#37213444';
        let x = rand() * 1600,
          y = rand() * 900;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + rand() * 9 - 4, y + rand() * 6 - 3);
        g.stroke();
      }
    }
    c.save();
    shadow(0);
    c.globalCompositeOperation = 'soft-light';
    c.globalAlpha = 0.59;
    c.drawImage(paper, 0, 0, 1600, 900);
    c.restore();
  }
  function clouds(x, y, s) {
    at(x, y, 0, s);
    poly('#ffda99', -155, 14, -129, -11, -85, -14, -50, -42, -11, -44, 9, -29, 67, -27, 99, 0, 155, 6, 162, 17);
    pop();
  }
  function house(x, y, s) {
    at(x, y, 0, s);
    shadow(6);
    poly('#E8742A', -130, -121, 79, -121, 143, -51, 144, 52, -132, 48);
    poly('#ffcc81', -134, -66, -56, -145, 21, -66, 22, 52, -132, 51);
    box(ink, 72, -177, 30, 80);
    poly('#933b37', -58, -155, 99, -153, 173, -51, 21, -51);
    poly(ink, -159, -54, -55, -164, 39, -60, 20, -53, -56, -132, -136, -49);
    box('#532f37', -97, -26, 52, 78, 3);
    for (let x of [46, 96]) {
      box('#ffeb75', x, -23, 29, 36);
      line('#763e35', 3, x + 14, -23, x + 14, 13);
    }
    pop();
  }
  function farm(t) {
    box('#f38c65', -50, -50, 1700, 1000);
    shadow(7);
    poly('#ffb167', -50, 179, 464, 206, 940, 189, 1660, 222, 1660, 660, -50, 660);
    // The scene keeps playing after the story, so drifting things wrap around instead of leaving.
    const drift = (x, v) => ((x + t * v + 400) % 2400) - 400;
    oval('#ffe483', 1082, 286 + Math.min(t, 6) * 6, 159);
    clouds(drift(306, 16), 134, 1.22);
    clouds(drift(1334, 10), 201, 0.88);
    clouds(drift(843, 22), 276, 0.42);
    for (let i = 0; i < 3; i++) {
      let x = drift(545 + 90 * i, 57),
        y = 185 - 29 * i + (i === 2 ? 39 : 0),
        h = 11 * Math.cos(t * 8 + i);
      line(ink, 6, x - 23, y - h, x, y + 6, x + 20, y - h);
    }
    poly(
      '#ab5962',
      -30,
      359,
      134,
      296,
      285,
      371,
      556,
      261,
      624,
      268,
      955,
      420,
      1150,
      367,
      1376,
      249,
      1464,
      270,
      1660,
      382,
      1660,
      675,
      -30,
      675,
    );
    poly('#584965', -30, 331, 336, 433, 590, 385, 923, 468, 1491, 322, 1660, 373, 1660, 678, -30, 678);
    for (let i = 0; i < 22; i++) {
      let x = rand() * 1670;
      oval('#25494c', x, 482, 24 + rand() * 58, 52 + rand() * 42);
    }
    house(1250, 437, 0.88);
    for (let x of [1050, 1424, 1491]) {
      box('#613842', x, 330, 14, 160);
      oval(pine, x + 7, 350, 35, 89);
    }
    poly('#839544', -40, 454, 520, 480, 1121, 461, 1640, 490, 1640, 950, -40, 950);
    for (let i = 0; i < 7; i++) {
      let x = -600 + 440 * i;
      poly(
        i % 2 ? '#af6336' : '#914736',
        770 + (x - 800) * 0.12,
        498,
        785 + (x - 800) * 0.12,
        498,
        x + 335,
        940,
        x,
        940,
      );
      for (let j = 0; j < 5; j++) {
        let d = (j + 1) ** 2 / 25;
        sprout(780 + (x - 650) * (0.12 + d * 0.88), 514 + d * 436, 0.18 + d * 0.88, Math.sin(t * 3 + i) * 0.12);
      }
    }

    for (let i = 0; i < 16; i++)
      sprout(i * 128 - 48, 1013 + rand() * 60, 1.4 + rand() * 0.7, Math.sin(t * 4 + i) * 0.13);
  }
  function head(surprise, blink) {
    shadow(7);
    oval(ink, 0, 0, 190, 150);
    oval(skin, -176, 54, 37, 43);
    oval(skin, 174, 52, 36, 42);
    box(skin, -166, -108, 333, 302, 126);
    poly(ink, -172, -27, -126, -56, -146, 37, -168, 48);
    poly(ink, 172, -27, 128, -52, 145, 36, 167, 48);
    oval('#df684c', -106, 78, 38, 18);
    oval('#df684c', 113, 77, 35, 18);
    for (let d of [-1, 1]) {
      let x = d * 72;
      at(x, surprise ? -39 : -4, d * (surprise ? 0.21 : -0.14));
      box(ink, -36, -7, 74, 16, 7);
      pop();
      if (blink) line(ink, 10, x - 20, 42, x + 20, 42);
      else {
        oval(ivory, x, 40, 33, surprise ? 43 : 29);
        oval(ink, x + 11, surprise ? 54 : 43, 13, 19);
        oval(ivory, x + 15, 39, 4);
      }
    }
    oval(ink, 0, 135, surprise ? 26 : 38, surprise ? 32 : 9);
    if (surprise) oval('#d36156', 0, 154, 15, 9);
    for (let d of [-1, 1]) {
      at(0, 90);
      c.scale(d, 1);
      poly(ink, -6, 0, 25, -7, 64, 13, 95, 10, 77, 32, 41, 35, 1, 22);
      pop();
    }
    oval('#d26039', 5, 73, 35, 25);
    at(-4, -84, -0.045);
    oval('#a35b27', 0, 9, 273, 55);
    poly('#eaa035', -275, 0, -109, -99, 8, -154, 113, -101, 275, 0, 92, 27, -92, 27);
    for (let i = -6; i <= 6; i++) line('#b25b2955', 4, 5, -144, 40 * i, 5);
    poly('#ffe073', -279, -7, -68, 8, 141, 2, 280, -7, 274, 12, 29, 29, -195, 21, -279, 8);
    poly('#9f4327', -143, -77, -17, -66, 146, -79, 175, -60, 13, -40, -179, -55);
    pop();
  }

  // The can rotates around the grip. Water falls from its spout to the seedling.
  function wateringCan(x, y, tilt, t) {
    const angle = 0.54 * tilt;
    at(x, y, angle);
    shadow(4);
    line('#2c535c', 16, -42, 52, -42, 0, 40, 0, 40, 52);
    poly('#276778', 36, 80, 147, 13, 161, 29, 56, 122);
    poly('#f9cb46', 133, 9, 157, -9, 181, 32, 154, 44);
    box('#4ea7ae', -69, 35, 137, 96, 15);
    box('#245761', -73, 30, 146, 18, 4);
    box('#abdbb9', -50, 54, 17, 62, 4);
    pop();
    if (tilt < 0.7) return;
    const sx = x + 171 * Math.cos(angle) - 10 * Math.sin(angle);
    const sy = y + 171 * Math.sin(angle) + 10 * Math.cos(angle);
    for (let i = 0; i < 16; i++) {
      const u = (t * 1.65 + i / 16) % 1;
      // End above the roots, in the leaning torso's local coordinates.
      const dx = 435 + (i % 4) * 13 - sx;
      oval(i % 2 ? '#bdeffd' : '#5ccad2', sx + dx * u, sy + (109 - sy) * u * u, 3, 7, -0.95 + 0.57 * u);
    }
  }

  // The blade pulls a channel through the wet soil.
  function hoe(x, y, motion) {
    at(x, y, -0.49 + 0.37 * motion);
    line('#753625', 21, 0, -81, 0, 240);
    line('#e49a47', 13, 0, -81, 0, 240);
    poly('#344454', -13, 215, 92, 235, 75, 276, -13, 245);
    poly('#c5d6cf', -12, 237, 79, 264, 75, 276, -13, 245);
    pop();
  }

  function farmer(t) {
    const travel = Math.min(t / 2, 1);
    const stride = travel < 1 ? Math.sin(t * Math.PI * 4) : 0;
    const lean = Math.min(1, Math.max(0, (t - 2) * 2));
    const work = lean * (0.5 + 0.5 * Math.sin((t - 2.5) * Math.PI * 2));
    at(-153 + travel * 947, 784);
    shadow(0);
    oval('#32213160', 0, 10, 158, 18);
    for (const d of [-1, 1]) {
      const foot = d * (46 + stride * 58);
      const lift = travel === 1 ? 0 : Math.max(0, d * Math.cos(t * Math.PI * 4)) * 30;
      shadow(4);
      line('#273952', 61, d * 40, -173, foot, -59 - lift);
      box('#eaa024', foot - 34, -86 - lift, 68, 76, 8);
      box('#ffc33b', foot - 35, -43 - lift, 97, 41, 15);
      box('#543339', foot - 36, -10 - lift, 99, 12, 4);
    }
    at(0, -154 - Math.abs(stride) * 9, 0.17 * lean);
    at(-104, -127, 0.28 * stride - 0.18);
    box('#24795e', -25, 0, 57, 126, 20);
    oval(skin, 3, 116, 29);
    pop();
    box('#23735f', -112, -187, 227, 189, 49);
    box('#294862', -89, -117, 183, 123, 18);
    for (const d of [-1, 1]) {
      at(67 * d, -170, d * 0.14);
      box('#375573', -15, 0, 31, 92);
      oval('#edaf47', 0, 61, 7);
      pop();
    }
    line('#718195', 4, -36, -78, 35, -78, 35, -41, 0, -33, -36, -41, -36, -78);
    at(4, -243, 0.07 + 0.12 * lean, 0.65);
    head(false, Math.floor(t * 12) % 23 === 9);
    pop();
    const x = 147 + lean * 32 - (rain ? 40 * work : 0),
      y = -54 - 26 * lean + (rain ? 20 * work : 0);
    line('#329572', 57, 85, -127, x, y);
    if (rain) hoe(x, y, work);
    else wateringCan(x, y, lean * (0.94 + 0.06 * work), t);
    oval(skin, x, y, 32, 29);
    pop();
    pop();
  }

  return (t) => {
    seed = 817;
    shadow(0);
    c.lineCap = 'round';
    farm(t);
    shadow(0);
    poly('#9a5337', 0, 735, 463, 716, 1110, 729, 1600, 701, 1600, 900, 0, 900);
    for (let i = 0; i < 128; i++) oval('#703f34', rand() * 1600, 751 + rand() * 155, 4 + rand() * 11, 3);
    if (rain) {
      box('#31455844', 0, 0, 1600, 900);
      for (let i = 0; i < 80; i++) {
        const y = (rand() * 900 + t * 490) % 900,
          x = rand() * 1600 - y * 0.22;
        line('#c7e8f699', 4, x, y, x - 6, y + 22);
      }
      const reach = Math.max(-60, 1110 - Math.max(0, t - 2.35) * 215);
      poly('#60b3bd', reach, 820, 1220, 801, 1600, 792, 1600, 871, 1110, 845, reach, 856);
      for (let i = 0; i < 10; i++) {
        const x = 1600 - ((i * 103 + t * 180) % 1050);
        if (x > reach) line('#caf4ec', 5, x, 831 + 9 * Math.sin(i), x + 30, 830 + 9 * Math.sin(i));
      }
    } else if (t > 2.35) oval('#713d32', 1230, 820, Math.min(156, (t - 2.35) * 140), 23);
    for (const x of [92, 245, 400, 1450, 1590]) sprout(x, 774, 1.25, 0.09 * Math.sin(t * 2 + x));
    farmer(t);
    const recovery = Math.min(1, Math.max(0, (t - 2.6) / 2));
    sprout(1240, 815, 1.19 + 0.13 * recovery, 0.31 * (1 - recovery) + 0.045 * Math.sin(t * 3));
    for (const x of [0, 179, 397, 1490, 1620]) sprout(x, 996, 1.85, 0.1 * Math.cos(t * 2 + x));
    grain();
  };
}
