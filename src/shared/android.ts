export const officialServer='https://ion.chem-studio.com';
export const release={version:'1.1.4',build:6};
export const download=`${officialServer}/IonStorm-${release.version}.apk`;
export const upgradeRequired={...release,download,error:`请更新安卓版至 v${release.version} 后联机：${download}`};
export function outdated(origin:string|null|undefined,build:string|null|undefined,path:string){
  if(origin!=='https://localhost' && !build)return false;
  if(!/^\/(?:ws|api\/(?:lobby|rooms))(?:\/|$)/.test(path))return false;
  return !build || !/^\d+$/.test(build) || Number(build)<release.build;
}
