import { readFileSync,copyFileSync } from 'node:fs';
const read = file=>JSON.parse(readFileSync(file,'utf8'));
const {version}=read('package.json');
const dir='android/app/build/outputs/apk/debug/';
const [apk]=read(dir+'output-metadata.json').elements;
if(apk.versionName!==version)throw Error('请先构建对应版本的安卓安装包');
copyFileSync(dir+apk.outputFile,`dist/client/IonStorm-${version}.apk`);
copyFileSync(dir+apk.outputFile,`${dir}IonStorm-v${version}-debug.apk`);
