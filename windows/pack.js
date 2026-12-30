'use strict';
/* node pack.js <unzipped Electron for Windows> <build>: names the program and gives it its icon and version */
const fs = require('fs'), path = require('path'), ResEdit = require('resedit');
const [dir, build] = [process.argv[2], +process.argv[3] || 0], NAME = 'CREOL LED Fiber Banner';
const exe = ResEdit.NtExecutable.from(fs.readFileSync(path.join(dir, 'electron.exe'))), res = ResEdit.NtExecutableResource.from(exe);
const ico = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico')));
const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0];
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, ico.icons.map(i => i.data));
const v = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0];
v.setFileVersion(1, 0, 0, build); v.setProductVersion(1, 0, 0, build);
v.setStringValues({lang: 1033, codepage: 1200}, {ProductName: NAME, FileDescription: NAME, CompanyName: 'netadmindave', LegalCopyright: '', InternalName: NAME, OriginalFilename: NAME + '.exe'});
v.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(path.join(dir, NAME + '.exe'), Buffer.from(exe.generate()));
fs.unlinkSync(path.join(dir, 'electron.exe'));
