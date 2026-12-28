// Start the shell: the toolbar and its settings, the cards and their apps, then the readings that fill them.
import {icons} from '/shell/ui.js'
import {emit} from '/shell/hub.js'
import {look} from '/shell/look.js'
import {start} from '/shell/live.js'
import {load} from '/shell/settings.js'
import {restore} from '/shell/tiles.js'
import '/shell/hero.js'
import '/shell/prefs.js'
import {applyGlass} from '/shell/glass.js'

icons(document)
await load()
applyGlass()
restore()
look()
start()
addEventListener('resize',()=>emit('redraw'))
