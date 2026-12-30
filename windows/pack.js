'use strict';
/*
  PACK.JS
  Turns "electron.exe" into our own program: gives it our name, icon and version number.
  build.sh runs it like this: node pack.js <folder with Electron> <build number>
*/
const fs = require('fs');
const path = require('path');
const ResEdit = require('resedit');                  // can change the icon and texts inside an .exe file

const NAME = 'CREOL LED Fiber Banner';
const ENGLISH = 1033;                                // Windows uses numbers for languages
const UNICODE = 1200;

const folder = process.argv[2];
const build = Number(process.argv[3]) || 0;

const oldFile = path.join(folder, 'electron.exe');
const program = ResEdit.NtExecutable.from(fs.readFileSync(oldFile));
const resources = ResEdit.NtExecutableResource.from(program);

// The icon
const icon = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico')));
const oldIcon = ResEdit.Resource.IconGroupEntry.fromEntries(resources.entries)[0];
const pictures = icon.icons.map(function (size) { return size.data; });        // one picture for every size
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(resources.entries, oldIcon.id, oldIcon.lang, pictures);

// What Windows shows under Properties > Details
const details = ResEdit.Resource.VersionInfo.fromEntries(resources.entries)[0];
details.setFileVersion(1, 0, 0, build);
details.setProductVersion(1, 0, 0, build);
details.setStringValues({ lang: ENGLISH, codepage: UNICODE }, {
  ProductName: NAME,
  FileDescription: NAME,
  CompanyName: 'netadmindave',
  LegalCopyright: '',
  InternalName: NAME,
  OriginalFilename: NAME + '.exe'
});
details.outputToResourceEntries(resources.entries);

// Save it under the new name
resources.outputResource(program);
fs.writeFileSync(path.join(folder, NAME + '.exe'), Buffer.from(program.generate()));
fs.unlinkSync(oldFile);
