import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {androidReport, androidRole, comparePlatforms} from '../extension/android-report.js';
test('specific Android button roles and unusual web role names retain correct counts',()=>{
  assert.equal(androidRole('android.widget.RadioButton'),'radio');
  assert.equal(androidRole('android.widget.ToggleButton'),'switch');
  assert.equal(androidRole('android.widget.Button'),'button');
  const result=comparePlatforms({controls:[],tokens:[]},{controls:[{role:'constructor'},{role:'__proto__'},{role:'button'}]});
  assert.equal(result.webRoles.constructor,1);assert.equal(result.webRoles.__proto__,1);assert.equal(result.webRoles.button,1);
});
test('decoded Android resources, roles and units remain separate from web', async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH || undefined});
  try {
    const page = await browser.newPage();
    await page.addScriptTag({content:`${androidRole.toString()}; ${androidReport.toString()}; ${comparePlatforms.toString()}`});
    const result = await page.evaluate(() => {
      const a = androidReport([
        {name:'AndroidManifest.xml',text:'<manifest package="test.app"/>'},
        {name:'values-night/colors.xml',text:'<resources><color name="ink">#ffffff</color><dimen name="label">14sp</dimen><string name="title">&lt;script&gt;</string></resources>'},
        {name:'layout/main.xml',text:'<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"><Button android:id="@+id/save" android:text="@string/title"/><EditText android:id="@+id/query"/></LinearLayout>'}
      ]);
      return {a, comparison:comparePlatforms(a,{controls:[{role:'button'}],tokens:{fontSizes:[{value:'14px',count:1}]}})};
    });
    assert.equal(result.a.package,'test.app');
    assert.deepEqual(result.a.controls.map(c => c.role),['button','textbox']);
    assert.equal(result.a.tokens[1].unit,'sp');
    assert.equal(result.a.strings[0].value,'<script>');
    assert.equal(result.comparison.webTokens.fontSizes[0].value,'14px');
    assert.equal(result.comparison.androidRoles.textbox,1);
    for (const xml of ['<!DOCTYPE x [<!ENTITY y SYSTEM "file:///private">]><x/>','<a><b></a>']) {
      assert.equal(await page.evaluate(text => {try{androidReport([{name:'bad.xml',text}]);return false;}catch{return true;}},xml),true);
    }
  } finally {await browser.close();}
});
