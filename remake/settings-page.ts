import {clockLabel,dayLength,dayLengths} from './daylight'
import {lookSettings} from './look-bar'
import {clipboardTabs} from './clipboard-tabs'
import './settings-page.css'

type Options={
  fromHome:boolean,paused:boolean,sun:number,dayMinutes?:number,sensitivity:number,desktopMouse:boolean,autoLock:boolean,
  ultra:boolean,aimDot:boolean,guided:boolean,sound:boolean,
  roomLabel:string,observe:boolean,finished:boolean
}

const icon=(path:string)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'
const check=(id:string,label:string,on:boolean,hidden=false)=>
  '<label'+(hidden?' hidden':'')+'><input type="checkbox" id="'+id+'"'+(on?' checked':'')+'>'+label+'</label>'
const action=(id:string,label:string,path:string,hidden=false)=>
  '<button type="button" id="'+id+'"'+(hidden?' hidden':'')+'>'+icon(path)+label+'</button>'

function shiftActions(s:Options){
  return `<div class="cp-section"><b>Shift</b><span>${s.finished?'Finished house':'Work site'}</span></div>
    <div class="sp-actions">
      ${action('visit',s.roomLabel,'M3 11 12 3l9 8M5 10v11h14V10M10 21v-7h4v7')}
      ${action('inspectRoom',s.observe?'Pick up tools':'Look around',s.observe?
        'M3 9h18v11H3zM8 9V5h8v4M3 13h18m-14-1v3m10-3v3':
        'M2 12Q12-2 22 12 12 26 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0')}
      ${action('save','Save shift','M4 3h12l4 4v14H4ZM8 3v6h7V3M8 21v-7h8v7')}
      ${action('plan','Site editor','M13 4H4v16h16v-8M9 15l1-4 9-9 3 3-9 9ZM17 4l3 3',s.finished)}
      ${action('keys','Controls','M2 6h20v13H2ZM6 10h1m4 0h1m4 0h1M7 15h10')}
      ${action('restart','Restart shift','M4 10a8 8 0 1 1 1 7M4 4v6h6')}
      ${action('mainMenu','Main menu','M4 6h16M4 12h16M4 18h16')}
      ${action('full','Fullscreen','M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5')}
    </div>`
}

export function settingsPage(s:Options):string{
  const time=clockLabel(s.sun)
  return `<header>
      <div class="cp-heading"><small>04 &nbsp; / &nbsp; ${s.fromHome?'Main menu':'On site'}</small><h2>Settings</h2></div>
      ${s.fromHome?'':`<em id="shiftStatus" class="cp-stamp" role="status">${s.paused?'Paused':'Live'}</em>`}
      ${s.fromHome?'':clipboardTabs('settings')}
      <button type="button" data-settings-close aria-label="Close settings">${icon('M5 5l14 14M19 5 5 19')}</button>
    </header>
    <div class="cp-body${s.fromHome?' sp-home':''}">
      <div class="cp-section"><b>Lighting and view</b>${s.desktopMouse?'<kbd>K</kbd>':''}</div>
      ${lookSettings}
      <div class="sp-range">
        <label for="sun">Time of day <output id="hour" for="sun">${time}</output></label>
        <input type="range" min="0" max="23.75" step=".25" value="${s.sun}" id="sun">
      </div>
      <div class="sp-range">
        <label for="dayLength">Day length</label>
        <select id="dayLength">${dayLengths.map(m=>'<option value="'+m+'" '+(dayLength(s.dayMinutes)===m?'selected':'')+'>'+(m?m+' minutes':'Fixed time')+'</option>').join('')}</select>
      </div>
      <div class="sp-range">
        <label for="sensitivity">Look sensitivity <output id="sensitivityValue" for="sensitivity">${s.sensitivity.toFixed(2)}×</output></label>
        <input type="range" min=".25" max="2.5" step=".05" value="${s.sensitivity}" id="sensitivity">
      </div>
      <div class="cp-section"><b>Preferences</b></div>
      <div class="sp-checks">
        ${check('ultra','Ultra graphics',s.ultra)}
        ${check('volume','Sound',s.sound)}
        ${check('aimDot','Aiming dot',s.aimDot)}
        ${check('guide','Work guides',s.guided)}
        ${check('lockMouse','Keep mouse in game',s.autoLock,!s.desktopMouse)}
      </div>
      ${s.fromHome?'':shiftActions(s)}
    </div>
    <footer>
      <button type="button" id="back" class="cp-primary">${s.fromHome?'Back':'Back to site'}</button>
      ${s.fromHome?'':`<button type="button" id="pauseShift" aria-keyshortcuts="P"><span id="pauseLabel">${s.paused?'Resume':'Pause'}</span><kbd>P</kbd></button>`}
      ${s.fromHome?'':'<button type="button" id="tools">Tools</button>'}
    </footer>`
}
