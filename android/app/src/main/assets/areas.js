'use strict';
/*
  AREAS.JS
  Divides the banner into parts that behave differently. For example, a logo that never changes,
  while the background twinkles.

  THE IDEA
    An area is a shape that you draw on the photo. Each pixel belongs to the area it is in.
    Pixels outside of all areas belong to "Everything else".
    Each part has a STYLE: which effect it shows, how fast, and in which colors.
*/

// The style of everything outside of the areas
let mainStyle = { effect: 'Rainbow sweep', colors: ['FF6A00', '0050FF'], speed: 1 };

// Each area is { name, outline, style }. The outline is a list of places on the banner, like in the map.
let areas = [];
let selectedArea = -1;                    // which one you are changing. -1 means "Everything else".


// ---------- Remembering them on this phone or PC ----------

function areasName() {
  return 'areas:' + controller.name;
}

function saveAreas() {
  remember(areasName(), { mainStyle: mainStyle, areas: areas });
}

function loadAreas() {
  const saved = recall(areasName());
  areas = [];
  selectedArea = -1;
  if (saved === null) return;
  mainStyle = saved.mainStyle;
  areas = saved.areas;
}


// ---------- Which area is a pixel in? ----------

// Imagine walking from the point to the right, all the way out, and count how often you cross
// the outline. An odd number means that you started inside, an even number means outside.
function isInside(outline, x, y) {
  let inside = false;
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];                     // the next corner. After the last comes the first.
    const lineCrossesOurHeight = (a.y > y) !== (b.y > y);
    if (!lineCrossesOurHeight) continue;
    const crossingX = a.x + (y - a.y) / (b.y - a.y) * (b.x - a.x);
    if (crossingX > x) inside = !inside;
  }
  return inside;
}

// Returns the number of the area, or -1. Where areas overlap, the newest one wins.
function findArea(x, y) {
  for (let i = areas.length - 1; i >= 0; i--) {
    if (isInside(areas[i].outline, x, y)) return i;
  }
  return -1;
}

function selectedStyle() {
  if (selectedArea === -1) return mainStyle;
  return areas[selectedArea].style;
}


// ---------- The buttons ----------

function makeAreaButton(text, whenTapped) {
  const button = document.createElement('button');
  button.textContent = text;
  button.onclick = whenTapped;
  byId('area-buttons').append(button);
  return button;
}

function updateAreaButtons() {
  byId('area-buttons').textContent = '';
  for (let i = -1; i < areas.length; i++) {
    let name = 'Everything else';
    if (areas.length === 0) name = 'Whole banner';
    if (i >= 0) name = areas[i].name;
    const button = makeAreaButton(name, function () { selectArea(i); });
    setPressed(button, i === selectedArea);
  }
  makeAreaButton('+ Add area', startDrawingArea);

  if (selectedArea === -1) setText('area-help', 'Add areas for parts that should stay the same or have their own effect.');
  else setText('area-help', "For a part that shouldn't change, choose Steady color or Dark.");
  setVisible('delete-area', selectedArea !== -1);
}

function selectArea(number) {
  selectedArea = number;
  updatePictureTab();
}

byId('delete-area').onclick = function () {
  areas.splice(selectedArea, 1);          // take one item out of the list
  selectedArea = -1;
  areasChanged();
};

function areasChanged() {
  saveAreas();
  layoutChanged();                        // pixels may belong to a different area now
  updatePictureTab();
}


// ---------- Drawing a new area ----------

let drawingArea = false;
let newOutline = [];

function startDrawingArea() {
  drawingArea = true;
  newOutline = [];
  openEditor('area');
}

function stopDrawingArea() {
  if (!drawingArea) return;
  drawingArea = false;
  newOutline = [];
  closeEditor();
}

// editor.js calls these three while your finger is on the photo
function areaTouchStart(x, y) {
  newOutline = [{ x: x, y: y }];
}

function areaTouchMove(x, y) {
  // Only keep a point if it is a little away from the last one, or we would collect thousands
  if (newOutline.length === 0) return;
  const last = newOutline[newOutline.length - 1];
  const distance = Math.hypot(x - last.x, y - last.y);
  if (distance > 0.01) newOutline.push({ x: clamp(x, 0, 1), y: clamp(y, 0, map.shape) });
}

function areaTouchEnd() {
  if (newOutline.length < 6) {            // that was a tap, not a shape
    newOutline = [];
    showToast('Keep your finger down and draw all the way around the area.');
    return;
  }

  // Find a name that is not taken yet
  let number = 1;
  while (areas.some(function (area) { return area.name === 'Area ' + number; })) number++;

  areas.push({
    name: 'Area ' + number,
    outline: newOutline,
    style: { effect: 'Steady color', colors: ['FFFFFF', '0050FF'], speed: 1 }
  });
  selectedArea = areas.length - 1;
  stopDrawingArea();
  areasChanged();

  const count = getLayout().pixels.filter(function (pixel) { return pixel !== null && pixel.area === selectedArea; }).length;
  if (count === 0) showToast('There are no pixels in this area.');
  else if (count === 1) showToast('1 pixel is in this area.');
  else showToast(count + ' pixels are in this area.');
}

byId('area-cancel').onclick = stopDrawingArea;


// ---------- Showing the outlines on the preview ----------

function drawOutline(pen, outline, scale, color, lineWidth) {
  if (outline.length < 2) return;
  pen.strokeStyle = color;
  pen.lineWidth = lineWidth;
  pen.beginPath();
  for (const place of outline) pen.lineTo(place.x * scale, place.y * scale);
  if (!drawingArea) pen.closePath();
  pen.stroke();
}

function drawAreas(pen, scale) {
  const thickness = scale / 320;          // the lines look the same on a small and a large canvas
  for (let i = 0; i < areas.length; i++) {
    if (i === selectedArea) drawOutline(pen, areas[i].outline, scale, '#fff', 2 * thickness);
    else drawOutline(pen, areas[i].outline, scale, 'rgba(255, 255, 255, 0.45)', thickness);
  }
  if (drawingArea) drawOutline(pen, newOutline, scale, '#ffc233', 2.5 * thickness);
}
