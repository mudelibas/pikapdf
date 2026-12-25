# dmgbuild settings: the app on the left, the Applications folder on the right.
import os
app = defines['app']  # noqa: F821
name = os.path.basename(app)
format = 'ULMO'
files = [app]
symlinks = {'Applications': '/Applications'}
icon = defines['icon']  # noqa: F821
icon_locations = {name: (150, 170), 'Applications': (390, 170)}
window_rect = ((200, 200), (540, 380))
default_view = 'icon-view'
show_toolbar = show_sidebar = show_status_bar = show_pathbar = False
icon_size = 110
text_size = 13
