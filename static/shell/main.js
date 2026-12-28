// Start the shell: the toolbar and its settings, the cards and their apps, then the readings that fill them.
import {icons} from '/shell/ui.js'
import {emit} from '/shell/hub.js'
import {look} from '/shell/look.js'
import {refresh} from '/shell/live.js'
import {arrange} from '/shell/tiles.js'
import '/shell/hero.js'
import '/shell/prefs.js'
import '/shell/glass.js'

icons(document)
arrange()
look()
refresh()
addEventListener('resize',()=>emit('redraw'))
