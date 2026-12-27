// Active stickers are labels. Only the other pages are actions.
export function clipboardTabs(page:'work'|'crew'|'roster'|'plan'|'settings',headerPause=page!=='settings'){
  function tab(name:'Work'|'Crew'|'Plan'|'Settings',key:string,action:string){
    const attrs='data-page="'+name.toLowerCase()+'" data-key="'+key+'"'
    if(!action)return '<span '+attrs+' aria-current="page">'+name+'</span>'
    const shortcut=key?' aria-keyshortcuts="'+key+'"':''
    return '<button type="button" '+attrs+' data-flip '+action+shortcut+
      ' title="Turn to '+name+(key?' ('+key+')':'')+'">'+name+'</button>'
  }
  const work=tab('Work','Q',page==='work'?'':page==='crew'?'data-order="work"':page==='plan'?'data-plan="work"':page==='settings'?'data-open-work':'id="manageWork"')
  const crew=tab('Crew','E',page==='work'?'data-work="flip"':page==='plan'?'data-plan="crew"':page==='settings'?'data-open-crew':'')
  const plan=tab('Plan','G',page==='plan'?'':'data-open-plan')
  const settings=tab('Settings','',page==='settings'?'':'data-open-settings')
  const pause=!headerPause?'':'<button type="button" data-toggle-shift aria-keyshortcuts="P"><span class="cp-live-only">Pause</span><span class="cp-paused-only">Resume</span><kbd>P</kbd></button>'
  const speaker='<button type="button" data-mute aria-label="Mute sound" aria-pressed="false"></button>'
  return speaker+'<nav class="cp-tabs" aria-label="Clipboard pages">'+work+crew+plan+settings+'</nav>'+pause
}
