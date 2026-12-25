# Pruebas locales de Electron

Usa datos ficticios, sin vincular cuentas, introducir claves reales ni enviar mensajes. Mantén el aislamiento de Electron activo. Prepara el escritorio de prueba con el particular general `kde.md`, también al seguir ejemplos del repositorio.

1. Separa los informes del perfil. Para que quepa `SingletonSocket`, dentro del proceso de prueba usa `umask 077` y crea una raíz corta por ejecución con `mktemp -d /tmp/wapr-XXXXXX`. Si falla, sal con error. Registra la limpieza solo después de obtener la ruta.
2. Crea bajo esa raíz directorios privados para HOME, TMPDIR y XDG, incluido `XDG_RUNTIME_DIR` con modo 0700. Expórtalos antes de iniciar hijos.
3. Cambia el entorno solo en la prueba. Conserva intactos el del gestor y la sesión real.
   - Usa el Xvfb privado y X11, salvo que lo que pruebas dependa de Wayland nativo: elimina `WAYLAND_DISPLAY`, apunta `DISPLAY` al Xvfb privado verificado y fija `XDG_SESSION_TYPE=x11`, `GDK_BACKEND=x11` y `QT_QPA_PLATFORM=xcb`.
   - Si depende de Wayland nativo, usa un `kwin_wayland --virtual` privado según `kde.md`: elimina `DISPLAY` y `XAUTHORITY`, apunta `WAYLAND_DISPLAY` a su socket y fija `XDG_SESSION_TYPE=wayland`, `GDK_BACKEND=wayland` y `QT_QPA_PLATFORM=wayland`. Comprueba primero que la ventana aparece en ese KWin y que Electron usa Wayland.
   - Para medir consumo en Wayland en la torre, deja a KWin solo los nodos de la Intel, como indica `kde.md`, y arranca Electron con `__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json` y `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/intel_icd.json`. Confirma que `app.getGPUFeatureStatus().gpu_compositing` dice `enabled` y que su proceso gráfico tiene abierto el nodo `renderD*` de la Intel y ningún `/dev/nvidia*`. Un nodo abierto no basta: también lo está cuando dibuja por software. Ni ese dibujo ni la NVIDIA sirven de referencia: con ella el proceso gráfico despierta unas 400 veces por segundo sin dibujar nada.
4. Incluso ante errores, espera la salida de los procesos propios antes de retirar solo la raíz temporal de esta ejecución.
