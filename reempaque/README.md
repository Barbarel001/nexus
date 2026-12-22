# Verificador de reempaque

Prototipo de una sola página para evitar que un paquete acabe en la caja de otro cliente.

1. **Recibir:** se asocia cada tracking con su cliente.
2. **Reempacar:** se abre la caja de un cliente y se escanea cada paquete antes de meterlo.
3. **Registro:** cuenta los avisos y descarga un CSV.

Abre `index.html` y pulsa **Registro > Cargar ejemplo** para probar con datos inventados.

## Límites

- Los datos viven en un solo navegador; no se sincronizan entre dispositivos.
- El tracking no dice de quién es el paquete: si se registra mal al recibirlo, el error pasa.
- Dos clientes con el mismo nombre se confunden: añade algo que los distinga, como los 4 últimos dígitos del teléfono.
- La cámara necesita HTTPS y un navegador con `BarcodeDetector`. Si no, sirve un lector USB/Bluetooth que escriba como teclado.
- El código de barras de algunas compañías trae más dígitos que el número impreso. Se corrige USPS; en las demás, registra y comprueba siempre escaneando.
