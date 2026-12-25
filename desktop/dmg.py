# The settings of dmgbuild for the macOS disk image (scripts/build-installer.js).
import os.path
app = defines['app']
files = [app]
symlinks = {'Applications': '/Applications'}
icon = os.path.join(defines['art'], 'icon.icns')
background = os.path.join(defines['art'], 'dmg.png')
format = 'ULMO'
window_rect = ((200, 160), (640, 420))
icon_size = 128
text_size = 13
icon_locations = {os.path.basename(app): (170, 210), 'Applications': (470, 210)}
hide_extension = [os.path.basename(app)]
default_view = 'icon-view'
show_status_bar = show_tab_view = show_toolbar = show_pathbar = show_sidebar = False
