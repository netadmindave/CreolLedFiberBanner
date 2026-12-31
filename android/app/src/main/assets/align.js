'use strict';
/*
  ALIGN.JS
  Makes the lights fit the photo, with the help of ANCHORS.

  THE IDEA
    The camera tells us where the lights are compared to each other, but not where they are on your photo. So we light
    four of them, each in its own color, and you drag their markers to the right places on the photo.
    From those four, we can calculate where all the others belong, even if the camera looked at the
    banner from an angle (see perspective.js).

  If all lights are in one straight line, such as a loose LED strip, two anchors are enough.
*/

let anchors = [];                         // each is { light, place, color, css }
let pointsBefore = [];                    // the lights before we moved anything
let pointsAfterCancel = [];
let draggedAnchor = -1;

const ANCHOR_COLORS = [
  { color: RED, css: '#ff4d4d' }, { color: GREEN, css: '#3dff7a' },
  { color: BLUE, css: '#5a9bff' }, { color: WHITE, css: '#ffffff' }
];

// pointsToRestore is what comes back if you tap Cancel
function openAlign(pointsToRestore) {
  const lights = chooseAnchors(map.points, map.shape);
  if (lights.length === 0) {
    showToast('First find the lights with the camera, or place them by hand.');
    return;
  }
  pointsBefore = JSON.parse(JSON.stringify(map.points));
  pointsAfterCancel = pointsToRestore;
  anchors = lights.map(function (light, i) {
    return { light: light, place: { x: map.points[light].x, y: map.points[light].y }, ...ANCHOR_COLORS[i] };
  });
  draggedAnchor = -1;
  openEditor(ALIGN_TOOL, 'align-tools');

  const colors = onlyThese([], OFF);
  for (const anchor of anchors) colors[anchor.light] = anchor.color;
  showTestLights(colors, 200);
}

function leaveAlign(keep) {
  if (editorTool !== ALIGN_TOOL) return;
  if (!keep) map.points = pointsAfterCancel;
  stopTestLights();
  closeEditor();
}

async function finishAlign() {
  leaveAlign(true);
  await askAboutLightsOutside();
  saveMap();
}

// LEDs that ended up outside of the photo are probably not part of the banner
async function askAboutLightsOutside() {
  const margin = 0.02;
  const outside = map.points.filter(function (point) {
    if (point === null || point.off) return false;
    return point.x < -margin || point.x > 1 + margin || point.y < -margin || point.y > map.shape + margin;
  });
  if (outside.length > 0) {
    const answer = await ask(outside.length + (outside.length === 1 ? ' light is' : ' lights are') + ' outside of the photo',
      'If they are not part of the banner, you can switch them off for good. You can undo this in "Edit lights".',
      [{ text: 'Keep them', value: 'keep' }, { text: 'Not used', value: 'off', main: true }]);
    if (answer === 'off') {
      for (const point of outside) point.off = true;
    }
  }
  for (const point of map.points) {       // the map can only store places on the banner
    if (point === null) continue;
    point.x = clamp(point.x, 0, 1);
    point.y = clamp(point.y, 0, map.shape);
  }
}


// ---------- Choosing the anchors ----------

/*
  Returns the numbers of four lights that are as close as possible to the four corners, in the order
  top left, top right, bottom right, bottom left. Or two, if the lights are (almost) in one line.
*/
function chooseAnchors(points, shape) {
  const lights = [];
  for (let i = 0; i < points.length; i++) {
    if (points[i] !== null && !points[i].off) lights.push(i);
  }
  if (lights.length === 0) return [];

  // The light for which a calculation gives the highest score
  function best(score) {
    return lights.reduce(function (winner, i) { return score(points[i]) > score(points[winner]) ? i : winner; });
  }
  // y counts more on a flat banner, so that "top" and "left" are equally important
  function y(point) { return point.y / shape; }
  const corners = [
    best(function (p) { return -p.x - y(p); }),
    best(function (p) { return p.x - y(p); }),
    best(function (p) { return p.x + y(p); }),
    best(function (p) { return -p.x + y(p); })
  ];
  const allDifferent = (new Set(corners).size === 4);
  if (allDifferent && makesGoodShape(corners.map(function (i) { return points[i]; }))) return corners;

  // Otherwise the two that are farthest apart
  let farthest = [lights[0], lights[0]];
  let longest = -1;
  for (const a of lights) {
    for (const b of lights) {
      const distance = Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y);
      if (distance > longest) {
        longest = distance;
        farthest = [a, b];
      }
    }
  }
  return (lights.length === 1) ? [lights[0]] : farthest;
}


// ---------- Moving everything along ----------

function moveLightsWithAnchors() {
  const from = anchors.map(function (anchor) { return pointsBefore[anchor.light]; });
  const to = anchors.map(function (anchor) { return anchor.place; });
  const transform = makeTransform(from, to);
  map.points = pointsBefore.map(function (point) {
    if (point === null) return null;
    if (point.off && point.x === 0 && point.y === 0) return point;   // it never had a real place
    return transformLight(point, transform);
  });
}

const ALIGN_TOOL = {
  // Take the closest anchor, wherever you touch. That way your finger does not have to cover it.
  touchStart: function (x, y) {
    let closest = Infinity;
    for (let i = 0; i < anchors.length; i++) {
      const distance = Math.hypot(anchors[i].place.x - x, anchors[i].place.y - y);
      if (distance < closest) {
        closest = distance;
        draggedAnchor = i;
      }
    }
    touchStart = { x: x, y: y };
    lightBefore = { ...anchors[draggedAnchor].place };
  },

  touchMove: function (x, y) {
    if (draggedAnchor < 0) return;
    const anchor = anchors[draggedAnchor];
    const old = anchor.place;
    anchor.place = {
      x: clamp(lightBefore.x + x - touchStart.x, 0, 1),
      y: clamp(lightBefore.y + y - touchStart.y, 0, map.shape)
    };
    // Four anchors must keep a proper shape. If they fold over, there is no way to calculate the others.
    const places = anchors.map(function (each) { return each.place; });
    if (anchors.length === 4 && !makesGoodShape(places)) anchor.place = old;
    moveLightsWithAnchors();
  },

  touchEnd: function () {
    draggedAnchor = -1;
  },

  touchCancel: function () {
    if (draggedAnchor >= 0) anchors[draggedAnchor].place = lightBefore;
    draggedAnchor = -1;
    moveLightsWithAnchors();
  },

  draw: function (pen, scale, dot) {
    for (const point of map.points) {
      if (point !== null && !point.off) drawRing(pen, point, scale, dot, 'rgba(255, 255, 255, 0.7)', false);
    }
    for (const anchor of anchors) {
      const x = anchor.place.x * scale;
      const y = anchor.place.y * scale;
      drawCircle(pen, x, y, 13 * dot, 7 * dot, '#000');
      drawCircle(pen, x, y, 13 * dot, 4 * dot, anchor.css);
      fillCircle(pen, x, y, 2.5 * dot, anchor.css);
    }
    if (draggedAnchor >= 0) drawMagnifier(anchors[draggedAnchor].place);
  }
};

byId('align-lights').onclick = function () { openAlign(JSON.parse(JSON.stringify(map.points))); };
byId('align-done').onclick = finishAlign;
byId('align-cancel').onclick = function () { leaveAlign(false); };
