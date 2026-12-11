const ASPECT = 16/9;
// 3D hand layout in metres (x right, y down in the image plane, z away from camera)
const MCP = [[-0.03, -0.09], [-0.01, -0.095], [0.01, -0.09], [0.03, -0.08]];
function hand({ o = 0, side = 'Right', pose = 'palm', cx = 0.5, cy = 0.6, k = 1, yaw = 0, score = 0.95, labelOverride }) {
  const P = Array.from({ length: 21 }, () => [0, 0, 0]);
  const extended = { palm: [1, 1, 1, 1], pinch: [1, 0, 0, 0], fist: [0, 0, 0, 0], thumbs: [0, 0, 0, 0], two: [1, 1, 0, 0], bud: [1, 1, 1, 1] }[pose];
  MCP.forEach(([x, y], f) => {
    const m = 5 + f * 4; P[m] = [x, y, 0];
    if (extended[f]) { P[m + 1] = [x, y - 0.045, 0]; P[m + 2] = [x, y - 0.07, 0]; P[m + 3] = [x, y - 0.09, 0]; }
    else { P[m + 1] = [x, y - 0.02, -0.025]; P[m + 2] = [x, y + 0.01, -0.04]; P[m + 3] = [x, y + 0.03, -0.02]; }
  });
  if (pose === 'bud') {   // fingertips converge on the thumb tip; o in 0..1 opens them toward a flat palm
    const G = [-0.01, -0.13, -0.01];
    MCP.forEach(([x, y], f) => { const m = 5 + f * 4; const open = [x, y - 0.09, 0], tip = [0, 1, 2].map((i) => G[i] + (open[i] - G[i]) * o);
      for (let j = 1; j <= 3; j++) { const a = j / 3; P[m + j] = [x + (tip[0] - x) * a, y + (tip[1] - y) * a, (tip[2]) * a]; } });
    const th = [-0.085, -0.04, 0]; P[4] = [0, 1, 2].map((i) => G[i] + (th[i] - G[i]) * o);
  } else if (pose === 'pinch') P[4] = [P[8][0] + 0.008, P[8][1] + 0.006, P[8][2] - 0.01];
  else if (pose === 'thumbs') P[4] = [-0.065, -0.165, -0.005];
  else if (pose === 'fist') P[4] = [-0.0, -0.05, -0.05];
  else P[4] = [-0.085, -0.04, 0];
  P[1] = [-0.02, -0.02, 0]; P[2] = [-0.05, -0.04, 0]; P[3] = [-0.07, -0.045, 0];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const R = P.map(([x, y, z]) => [x * c + z * s, y, -x * s + z * c]);
  const landmarks = R.map(([x, y, z]) => ({ x: cx + (k * x) / ASPECT / 0.09 * 0.15, y: cy + (k * y) / 0.09 * 0.15, z: 0 }));
  const worldLandmarks = R.map(([x, y, z]) => ({ x: side === 'Right' ? -x : x, y, z }));   // the fixture's native geometry is a left hand; a right hand is its mirror image
  const mpLabel = labelOverride ?? side;   // MediaPipe's label is the anatomical hand (frames are selfie-mirrored)
  return { landmarks, worldLandmarks, label: mpLabel, score };
}


export { hand };