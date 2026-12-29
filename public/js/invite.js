import { $, openDialog, toast } from './ui.js'

const MODULE_SIZE = 8
const MARGIN = 4    // in modules, scanners need it

export async function showInvite({ room, link }) {
  $('#invite-room').textContent = room
  $('#invite-link').value = link
  $('#share-link').hidden = !navigator.share
  $('#qr-code').hidden = true
  openDialog($('#invite-dialog'))
  try {
    const { qrcode } = await import('./qrcode-generator/qrcode.mjs')
    if ($('#invite-link').value === link) drawQrCode($('#qr-code'), qrcode, link)
  } catch (e) {
    // The link is still there to copy.
  }
}

function drawQrCode(canvas, qrcode, text) {
  const code = qrcode(0, 'M')
  code.addData(text)
  code.make()
  const count = code.getModuleCount()
  canvas.width = canvas.height = (count + 2 * MARGIN) * MODULE_SIZE
  const context = canvas.getContext('2d')
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#000'
  for (let row = 0; row < count; row++) {
    for (let column = 0; column < count; column++) {
      if (code.isDark(row, column)) {
        context.fillRect((column + MARGIN) * MODULE_SIZE, (row + MARGIN) * MODULE_SIZE, MODULE_SIZE, MODULE_SIZE)
      }
    }
  }
  canvas.hidden = false
}

export function setUpInvite() {
  $('#copy-link').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('#invite-link').value)
      toast('Invite link copied.')
    } catch (e) {
      // The clipboard is only available over HTTPS, and with permission.
      $('#invite-link').select()
      toast('Copy the selected link to share it.')
    }
  })
  $('#share-link').addEventListener('click', async () => {
    try {
      await navigator.share({
        title: 'Hushwords',
        text: `Join my Hushwords room "${$('#invite-room').textContent}"`,
        url: $('#invite-link').value,
      })
    } catch (e) {
      if (e.name !== 'AbortError') toast("Sharing didn't work. Copy the link instead.")
    }
  })
}
