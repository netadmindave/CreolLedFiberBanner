'use strict';
/*
  PERSPECTIVE.JS
  The mathematics for converting places in one picture to places in another.

  A photo taken from an angle shows a rectangle as a slanted shape. This is called PERSPECTIVE: things that
  are farther away look smaller. The formula for it is a fraction. For a place (u, v) in a square, where
  both go from 0 to 1, the place in the photo is:

      x = (a*u + b*v + c) / (g*u + h*v + 1)
      y = (d*u + e*v + f) / (g*u + h*v + 1)

  The 8 numbers a to h follow from where the four corners of the square end up. If the camera looks straight at
  the banner, g and h are 0 and the bottom of the fraction disappears.
*/

// corners: top left, top right, bottom right, bottom left
function calculatePerspective(corners) {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;

  // How far is this shape from a parallelogram? If it is one, both of these are 0.
  const sumX = topLeft.x - topRight.x + bottomRight.x - bottomLeft.x;
  const sumY = topLeft.y - topRight.y + bottomRight.y - bottomLeft.y;

  const rightX = topRight.x - bottomRight.x;
  const rightY = topRight.y - bottomRight.y;
  const bottomX = bottomLeft.x - bottomRight.x;
  const bottomY = bottomLeft.y - bottomRight.y;
  const divisor = rightX * bottomY - bottomX * rightY;
  const g = (sumX * bottomY - bottomX * sumY) / divisor;
  const h = (rightX * sumY - sumX * rightY) / divisor;

  return {
    a: topRight.x - topLeft.x + g * topRight.x,
    b: bottomLeft.x - topLeft.x + h * bottomLeft.x,
    c: topLeft.x,
    d: topRight.y - topLeft.y + g * topRight.y,
    e: bottomLeft.y - topLeft.y + h * bottomLeft.y,
    f: topLeft.y,
    g: g,
    h: h
  };
}

// From the square to the photo
function squareToPhoto(p, u, v) {
  const bottom = p.g * u + p.h * v + 1;
  return {
    x: (p.a * u + p.b * v + p.c) / bottom,
    y: (p.d * u + p.e * v + p.f) / bottom
  };
}

// From the photo to the square: the same formula, solved for u and v.
// Multiplying by the bottom of the fraction gives two ordinary equations with two unknowns:
//     (a - g*x) * u + (b - h*x) * v = x - c
//     (d - g*y) * u + (e - h*y) * v = y - f
function photoToSquare(p, x, y) {
  const a1 = p.a - p.g * x;
  const b1 = p.b - p.h * x;
  const c1 = x - p.c;
  const a2 = p.d - p.g * y;
  const b2 = p.e - p.h * y;
  const c2 = y - p.f;
  const divisor = a1 * b2 - a2 * b1;
  return {
    x: (c1 * b2 - c2 * b1) / divisor,
    y: (a1 * c2 - a2 * c1) / divisor
  };
}

// Walking around four corners, we must always turn right. If we ever turn left, the shape is dented or folded.
// It must also not be too thin, compared to its length.
function makesGoodShape(corners) {
  const diagonal = Math.hypot(corners[0].x - corners[2].x, corners[0].y - corners[2].y);
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const c = corners[(i + 2) % 4];
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);        // positive = right
    if (turn < 0.01 * diagonal * diagonal) return false;
  }
  return true;
}


// ---------- From one set of places to another ----------

/*
  Returns a function that converts places, so that every place in "from" lands on the same one in "to".
    4 places: with perspective, by going through the square
    2 or more, but not 4 corners: only moving, turning and zooming (see fitSimilarity)
    1 place: only moving
*/
function makeTransform(from, to) {
  if (from.length === 4) {
    const first = calculatePerspective(from);
    const second = calculatePerspective(to);
    return function (place) {
      const inSquare = photoToSquare(first, place.x, place.y);
      return squareToPhoto(second, inSquare.x, inSquare.y);
    };
  }
  return fitSimilarity(from, to);
}

/*
  Finds the best way to move, turn and zoom "from" so that it lands on "to". It does not have to fit exactly: small
  errors are averaged out. The formula for turning and zooming at once is:
      x' = c*x - s*y      y' = s*x + c*y
*/
function fitSimilarity(from, to) {
  const count = from.length;
  let fromX = 0, fromY = 0, toX = 0, toY = 0;                        // the centers of both sets
  for (let i = 0; i < count; i++) {
    fromX += from[i].x / count;
    fromY += from[i].y / count;
    toX += to[i].x / count;
    toY += to[i].y / count;
  }
  let same = 0, turned = 0, total = 0;
  for (let i = 0; i < count; i++) {
    const x = from[i].x - fromX;
    const y = from[i].y - fromY;
    const newX = to[i].x - toX;
    const newY = to[i].y - toY;
    same += x * newX + y * newY;
    turned += x * newY - y * newX;
    total += x * x + y * y;
  }
  const c = (total > 0) ? same / total : 1;
  const s = (total > 0) ? turned / total : 0;
  return function (place) {
    const x = place.x - fromX;
    const y = place.y - fromY;
    return { x: toX + c * x - s * y, y: toY + s * x + c * y };
  };
}

// Converts a light: its place, and also its size
function transformLight(light, transform) {
  const center = transform(light);
  const step = 0.01;                      // see how much a small step grows or shrinks
  const right = transform({ x: light.x + step, y: light.y });
  const below = transform({ x: light.x, y: light.y + step });
  const growthX = Math.hypot(right.x - center.x, right.y - center.y) / step;
  const growthY = Math.hypot(below.x - center.x, below.y - center.y) / step;
  return { ...light, x: center.x, y: center.y, radius: light.radius * (growthX + growthY) / 2 };
}
