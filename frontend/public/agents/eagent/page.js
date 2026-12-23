// The eagent install page: the command with the pairing code from the link
// (#pair=AV2-...&city=test). The code never leaves the browser.
(function () {
  'use strict'
  // eAgent 0.8.0 (tag v0.8.0), pinned: the installer checked by its SHA-256,
  // and the source it builds from the same commit (EAGENT_REF), so the command
  // always runs exactly what was reviewed, whatever is pushed later.
  var COMMIT = 'c4374f1bba572d098e89e708dfd7172b52a59e3f'
  var SHA256 = 'ffdadceef1b7ba9651edac7685dd0cbe92795b2197c6936dd3cc9ab800e3cd90'
  var SCRIPT = 'https://raw.githubusercontent.com/quanterall/eagent/' + COMMIT + '/install.sh'
  var p = new URLSearchParams(location.hash.slice(1))
  var code = (p.get('pair') || '').toUpperCase().replace(/[^A-Z2-7-]/g, '')
  if (!/^AV2-?([A-Z2-7]{4}-?){6}[A-Z2-7]{2}$/.test(code)) code = ''
  var test = p.get('city') === 'test' || location.hostname === 'test-city.averato.com'
  var cmd = 'curl -fsSL ' + SCRIPT + ' -o eagent-install.sh && echo "' + SHA256 + '  eagent-install.sh" | sha256sum -c && EAGENT_REF=' + COMMIT +
            ' sh eagent-install.sh' + (code ? ' --pair ' + code : '') + (test ? ' --test-city' : '')
  var box = document.getElementById('cmd'), status = document.getElementById('status')
  box.textContent = cmd
  document.getElementById('paired-note').hidden = !code
  document.getElementById('unpaired-note').hidden = !!code
  // The code stays out of the browser's history once the command is shown.
  if (code && history.replaceState) history.replaceState(null, '', location.pathname + (test ? '#city=test' : ''))
  function select () { var r = document.createRange(); r.selectNodeContents(box); var s = getSelection(); s.removeAllRanges(); s.addRange(r) }
  document.getElementById('copy').addEventListener('click', function () {
    try {
      navigator.clipboard.writeText(cmd).then(function () { status.textContent = 'Copied.' },
        function () { select(); status.textContent = 'Selected: copy it with your menu.' })
    } catch (e) { select(); status.textContent = 'Selected: copy it with your menu.' }
  })
  var share = document.getElementById('share')
  if (navigator.share) {
    share.hidden = false
    document.getElementById('share-note').hidden = !code
    share.addEventListener('click', function () {
      navigator.share({ title: 'Install eagent', text: cmd }).then(function () { status.textContent = 'Sent.' }, function () {})
    })
  }
})()
