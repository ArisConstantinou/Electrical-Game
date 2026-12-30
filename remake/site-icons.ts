// Paths use the same 24-unit optical grid as the toolbox and clipboard.
const ladder='M13 3v18m8-18v18M13 6h8m-8 5h8m-8 5h8m-8 4h8'
const fold='M4 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M6 9v6l-3 6M6 15l4 6M6 9l4 3 3-2'
const rotate='M20 9a8 8 0 1 0-.8 8M20 3v6h-6'
const tray='M2 5h3l4 10h10l3-7H7m2 7 1 5h3l2-5m2 4a2 2 0 1 0 4 0 2 2 0 1 0-4 0'
const person='M9 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M11 9l-2 5 5 1-1 5M9 14l-2 4-4 1M5 11l6-2 3 2 4-3'
const paths:Record<string,string>={
  chisel:'M10 3h4v8l4 7v3H6v-3l4-7zM6 18h12',
  spike:'M10 3h4v11l-2 8-2-8zM10 13h4',
  slim:'M10 4h4v16h-4zM2 12h5m-3-3 3 3-3 3m18-3h-5m3-3-3 3 3 3',
  wide:'M9 4h6v7l3 9H6l3-9zM8 9H2m3-3-3 3 3 3m11-3h6m-3-3 3 3-3 3',
  leanUp:'M3 19h18M3 17 17 6l2 3L5 19M4 10V3m-3 3 3-3 3 3',
  leanDown:'M3 5h18M3 7l14 11 2-3L5 5M4 13v8m-3-3 3 3 3-3',
  claw:'M3 10V5l10-1q6 0 9 8l-8-3H3zM9 10v11h4V10',
  face:'M3 4h7v8H3zM10 6h5l6 5-6-2h-5M12 10l-1 11h4V10',
  pail:'M4 9h16l-2 12H6L4 9ZM6 9a6 6 0 0 1 12 0M5 13h14M9 17h6',
  scoop:'M2 21h20M3 18l6-8 6 6-12 2M12 13l3-4 5-2M6 3v6M3 6l3 3 3-3',
  spread:'M2 21h20M3 17l6-8 6 6-12 2M12 12l3-4 5-2M2 5h9M8 2l3 3-3 3',
  climb:'M15 2v20m6-20v20M15 6h6m-6 5h6m-6 5h6m-6 5h6M5 10V2M2 5l3-3 3 3M9 7a1.6 1.6 0 1 0 3.2 0 1.6 1.6 0 1 0-3.2 0M15 8l-5 3-2 5 5-1 2 2m-7-1-2 5m4-10-5 3',
  descend:ladder+'M6 5v15m-4-4 4 4 4-4',carry:ladder+fold,place:ladder+'M2 12l3 3 5-7',
  wheel:'M5 6a9 9 0 0 1 15 1m0-5v5h-5M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0M12 5v8l-7 4m7-4 7 4M10 13a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  start:'M12 2v10M7 5a9 9 0 1 0 10 0',stop:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M9 9h6v6H9z',
  push:tray,park:'M4 3v8m5-8v8M2 16h20M6 16v5m12-5v5',right:rotate+'M7 11h10l-2 5H9z',
  tip:'M2 4l4 2-1 10 8 3 8-6L6 6M10 19a2 2 0 1 1-4 0 2 2 0 1 1 4 0M14 7V2m-3 3 3-3 3 3M20 17l-2 4m4-3-1 3',
  pickup:'M12 13V2M8 6l4-4 4 4M6 10H3v11h18V10h-3M8 17h8',
  drop:'M12 2v12m-4-4 4 4 4-4M3 13v8h18v-8',rotate,cancel:'M5 5l14 14M5 19 19 5',
  blocked:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M6 6l12 12',
  use:'M8 13V4a1.5 1.5 0 0 1 3 0v7-3a1.5 1.5 0 0 1 3 0v3-2a1.5 1.5 0 0 1 3 0v3-1a1.5 1.5 0 0 1 3 0v5l-3 6H9l-6-8a1.6 1.6 0 0 1 2-2l3 3z',
  run:person,jump:'M2 21h20M12 17V3M6 9l6-6 6 6',crouch:'M13 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M14 9l-6 6 7 1-4 5h5m-4-10 3 2h5M4 4v7M2 9l2 2 2-2',
  hammer:'M4 7h12l5 4-5 2H4zM10 13v8h4v-8M6 4Q12 0 18 4m-3 0h3V1',
  adjust:'M3 7h5m4 0h9M3 17h10m4 0h4M8 5h4v4H8zM13 15h4v4h-4z',
  single:'M5 5h14v14H5zM10 12h4',double:'M2 6h20v12H2zM12 6v12M6 12h2m8 0h2',
  panel:'M5 3h14v18H5zM8 8h8m-8 4h8m-8 4h8',mark:'M3 19 17 5l3 3L6 22H3zM15 7l3 3',
  floor:'M2 20h20M4 4v9q0 4 4 4h12M8 4v7q0 2 2 2h10',wall:'M4 22V2h16M8 20V10q0-4 4-4h8m-8 14V10h8',
  crew:person+'M20 4v16',site:'M2 11 12 3l10 8M5 9v12h14V9M10 21v-7h4v7',
  shovel:'M4 15l4-4 5 5-4 4-7 2zM10 14 18 6m-3-3 6 6q3-7-6-6z',
  throw:'M3 17h9l-3 4H5zM7 13Q11 2 21 9m-6 2 6-2-2-6',
  water:'M12 2C10 6 5 11 5 15a7 7 0 0 0 14 0c0-4-5-9-7-13zM8 15q0 3 3 3',
  mix:'M3 9h18l-3 12H6zM9 9l-1-6 4-1 1 7M7 15c3-3 6 3 10 0',
  done:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M7 12l4 4 6-8',
  wait:'M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4',
  aim:'M5 12a7 7 0 1 0 14 0 7 7 0 1 0-14 0M12 2v6m0 8v6M2 12h6m8 0h6'
}

export function pictogram(node:HTMLElement,name:string,label:string){
  if(node.getAttribute('aria-label')!==label)node.setAttribute('aria-label',label)
  if(node.dataset.icon===name)return
  node.removeAttribute('title')
  node.dataset.icon=name
  const path=paths[name]??paths.use
  node.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>'
}

export function actionImage(label:string){
  if(/square face|chisel edge/i.test(label))return 'hammer'
  if(/blocked|not enough|cannot|can.t|unable|no room|too far|obstruct/i.test(label))return 'blocked'
  if(/turn wheel/i.test(label))return 'wheel'
  if(/stop mixer|mixer stopped|paused/i.test(label))return 'stop'
  if(/start mixer|resume mixer|mixer on|mixer started/i.test(label))return 'start'
  if(/climb down/i.test(label))return 'descend'
  if(/carry ladder/i.test(label))return 'carry'
  if(/ladder/i.test(label))return 'place'
  if(/park wheel/i.test(label))return 'park'
  if(/right wheel/i.test(label))return 'right'
  if(/pick up/i.test(label))return 'pickup'
  if(/^drop /i.test(label))return 'drop'
  if(/jump|climb out/i.test(label))return 'jump'
  if(/wheelbarrow|steer|return mortar/i.test(label))return 'push'
  if(/throw/i.test(label))return 'throw'
  if(/dig|sand|soil|scoop|recover/i.test(label))return 'shovel'
  if(/water|hose/i.test(label))return 'water'
  if(/mixing|wait/i.test(label))return 'wait'
  if(/mortar|cement|pail/i.test(label))return 'mix'
  if(/aim|closer|point|centre|target/i.test(label))return 'aim'
  if(/done|ready|saved|complete|placed|fixed|secured/i.test(label))return 'done'
  return 'use'
}
