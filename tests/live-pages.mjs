import {chromium} from 'playwright';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {collectPage} from '../extension/collector.js';
import {renderHTML,controlsCSV} from '../extension/report.js';
const root=fileURLToPath(new URL('../',import.meta.url));
const output=join(root,'reports','live')+'/';
await mkdir(output,{recursive:true});
const browsers=[
 ['chrome',process.env.CHROME_PATH||join(process.env.ProgramFiles||'C:/Program Files','Google/Chrome/Application/chrome.exe')],
 ['edge',process.env.EDGE_PATH||join(process.env['ProgramFiles(x86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe')]
];
const results=[];
for(const [name,executablePath] of browsers){
 let context;
 try{
  context=await chromium.launchPersistentContext(join(root,'.profiles',name),{executablePath,headless:true,ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging'],viewport:{width:1280,height:900}});
  const page=await context.newPage(),cdp=await context.newCDPSession(page),browserCdp=await context.browser().newBrowserCDPSession();
  const extension=await browserCdp.send('Extensions.loadUnpacked',{path:join(root,'extension')});
  console.log(name+': installed '+extension.id);
  for(const [site,url] of [['vkui','https://vkui.io/overview/components-showcase/'],['vk','https://vk.com/']]){
   try{
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:45000});await page.waitForTimeout(1500);
    const report=await page.evaluate(collectPage),base=output+name+'-'+site;
    await writeFile(base+'.json',JSON.stringify(report,null,2));
    await writeFile(base+'.html',renderHTML(report));await writeFile(base+'.csv',controlsCSV(report));
    await page.screenshot({path:base+'.png'});
    let popupStatus='not checked';
    try{
     await page.bringToFront();
     const {targetInfos}=await browserCdp.send('Target.getTargets',{filter:[{type:'tab'}]});
     const tab=targetInfos.find(t=>t.url===page.url())||targetInfos.at(-1);
     if(!tab) throw new Error('No browser tab target');
     await browserCdp.send('Extensions.triggerAction',{id:extension.id,targetId:tab.targetId});
     await page.waitForTimeout(500);
     let popup=context.pages().find(p=>p.url().startsWith('chrome-extension://'+extension.id+'/'));
     if(!popup){
      // Headless does not expose the action window; run the same popup document
      // in a tab after triggerAction grants activeTab to the inspected page.
      popup=await context.newPage();
      await popup.goto('chrome-extension://'+extension.id+'/popup.html');
      await page.bringToFront();await popup.reload();
     }
     if(popup){
      await popup.locator('#scan').click({timeout:10000});
      await popup.locator('#result').waitFor({timeout:15000});
      popupStatus=await popup.locator('#status').innerText();
      await popup.screenshot({path:base+'-popup.png'});await popup.close();
     }else popupStatus='popup is not exposed by headless browser';
    }catch(e){popupStatus=e.message}
    results.push({browser:name,site,url:report.page.url,title:report.page.title,rendered:report.coverage.rendered,controls:report.controls.length,components:report.components.length,popupStatus,extension:extension.id});
    console.log(JSON.stringify(results.at(-1)));
   }catch(e){results.push({browser:name,site,error:e.message});console.log(name+' '+site+': '+e.message)}
  }
 }catch(e){results.push({browser:name,error:e.message});console.log(name+': '+e.message)}
 finally{await context?.close()}
}
await writeFile(output+'results.json',JSON.stringify(results,null,2));
