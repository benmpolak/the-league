// The League as a manager sees it, on the made-up demo season. ?nosync keeps it off Firebase altogether.
const open = async (h, view) => {
  await h.page.goto(`${h.origin}/?demo&nosync`);
  await h.page.waitForFunction(() => typeof state !== 'undefined' && state.phase === 'season');
  await h.page.addStyleTag({ content: '#toast{display:none}' }); // the demo's welcome message would cover the pictures
  if (view !== 'dash') { await h.page.evaluate(v => { state.view = v; render(); }, view); await h.page.waitForFunction(v => state.view === v, view); }
};
const look = (name, view, ...words) => ({ name, go: async h => { await open(h, view); await h.sees(...words); await h.shot(name); } });
module.exports = {
  app: 'The League',
  start: ({ serve }) => serve('.'),
  walks: [
    look('Home', 'dash', 'Needs your attention'),
    { name: 'My Team', go: async h => {
      await open(h, 'team'); await h.sees('The pitch'); await h.shot('the pitch');
      const w = await h.page.locator('#teamMgr').evaluate(e => e.getBoundingClientRect().width); h.must(w >= 130, 'the manager picker is too thin to read');
    } },
    look('Transfers', 'transfers', 'Waiver list'), look('Matches', 'h2h', 'The real fixtures'), look('League Table', 'table', 'The Table', 'Form'), look('Cups', 'cup', 'still standing'),
    look('Media', 'media', 'The press room'), look('Data Room', 'data', 'The Player Explorer'), look('All Squads', 'squads', 'Every roster as it stands'), look('Rules', 'rules', 'The Basics'),
    { name: 'Getting around', go: async h => {
      await open(h, 'dash'); const to = h.page.locator('#nav [data-view="table"]').filter({ visible: true }).first();
      if (!await to.count()) await h.hit('.nav-more summary');
      await h.hit(to); await h.page.waitForFunction(() => state.view === 'table'); await h.page.goBack(); await h.page.waitForFunction(() => state.view === 'dash'); await h.shot('back home');
    } },
  ],
};
