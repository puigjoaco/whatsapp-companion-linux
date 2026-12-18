# Pruebas locales de Electron

Usa datos ficticios, sin vincular cuentas, introducir claves reales ni enviar mensajes. Mantén el aislamiento de Electron activo. Prepara el escritorio de prueba con el particular general `kde.md`, también al seguir ejemplos del repositorio.

1. Separa los informes del perfil. Para que quepa `SingletonSocket`, dentro del proceso de prueba usa `umask 077` y crea una raíz corta por ejecución con `mktemp -d /tmp/wapr-XXXXXX`. Si falla, sal con error. Registra la limpieza solo después de obtener la ruta.
2. Crea bajo esa raíz directorios privados para HOME, TMPDIR y XDG, incluido `XDG_RUNTIME_DIR` con modo 0700. Expórtalos antes de iniciar hijos.
3. Solo en la prueba, elimina `WAYLAND_DISPLAY` del entorno y apunta `DISPLAY` al Xvfb privado verificado. Fija `XDG_SESSION_TYPE=x11`, `ELECTRON_OZONE_PLATFORM_HINT=x11`, `GDK_BACKEND=x11` y `QT_QPA_PLATFORM=xcb`. Conserva intactos el entorno del gestor y la sesión real.
4. Incluso ante errores, espera la salida de los procesos propios antes de retirar solo la raíz temporal de esta ejecución.
