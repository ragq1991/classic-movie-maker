const B = require(require('path').join(__dirname, '..', '..', 'ui', 'exportcmd.js'));
let s = ''; process.stdin.on('data', (d) => (s += d)).on('end', () => {
  const { project, opt, caps } = JSON.parse(s);
  const fonts = { regular: '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', bold: '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf' };
  opt.fontResolver = (sp) => (sp.bold ? fonts.bold : fonts.regular);
  try { process.stdout.write(JSON.stringify(B.build(project, opt, caps))); } catch (e) { process.stdout.write(JSON.stringify({ error: e.message })); }
});
