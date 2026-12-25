# hebra-mcp: SPEC v1

Estado: borrador, 26 sep 2026. Tareas en Lumbre: proyecto «hebra-mcp» (anidado en «21.13 Hebra»).
Hechos de Hebra medidos en `~/code/hebra` en `cf883cb9` (26 sep 2026), solo lectura.

## 1. Objetivo

Dar a Claude (Claude Code y Claude Desktop) acceso a la biblioteca de notas de Hebra mediante un
servidor MCP que **lee** la biblioteca y **crea, edita y organiza** contenido sin riesgo de perder
texto (D2, ampliada el 28 sep 2026 y, con la papelera y las versiones anteriores, el 30 sep 2026;
D9, crear y renombrar carpetas y añadir adjuntos, el 3 oct 2026; D10, listar los ficheros sueltos
y mandarlos a la papelera, el 9 oct 2026; D11, leer y escribir una nota por apartados, el 9 oct 2026;
D13, buscar texto exacto línea a línea y leer una nota por líneas, el 10 oct 2026; D14,
sustituir en un lote de notas con simulación previa y vuelta atrás, el 10 oct 2026; D15,
leer el contenido de un fichero suelto y reemplazar el texto de uno con la base
comprobada, el 10 oct 2026; D17, crear, renombrar, mover y duplicar ficheros sueltos, el 12 oct 2026; D27, importar un Office, el 21 nov 2026; D28, editar hojas de cálculo y presentaciones por lotes, el 21 nov 2026).

## 2. Aceptación de v1

1. David vincula `hebra-mcp` a su biblioteca desde el flujo de aprobación de Hebra
   (Ajustes > Sincronización) y el proceso descarga la biblioteca completa.
2. Desde Claude Code, todas las herramientas de §5 responden con el esquema de §5.
3. Una nota creada o ampliada desde Claude aparece en Hebra (Mac e iPhone) tras un ciclo de sync.
4. Si Claude añade texto a una nota que David está editando a la vez, aparece una copia de
   conflicto visible en Hebra y ningún texto se pierde.
5. Ninguna nota de una carpeta o etiqueta privada llega a Claude por ninguna herramienta
   (títulos, cuerpos, fragmentos de búsqueda, enlaces, backlinks ni recuentos).
6. Los logs no contienen títulos, cuerpos, consultas ni argumentos de herramientas.
7. Al revocar la conexión en Lumbre, el proceso deja de sincronizar y lo dice en `hebra_status`. Si
   la misma credencial vuelve a valer (agente reactivado en Hebra), vuelve solo, sin reiniciar (D24).

El conector remoto (D6) añade su propia aceptación en §12.7.

## 3. Decisiones de David (26 sep–3 nov 2026, cerradas; D12, ficheros de trabajo, D13, `hebra_grep` y lectura por líneas, D14, `hebra_replace_in_notes`, y D15, leer y reemplazar ficheros sueltos, el 10 oct 2026; D16, cierre del audit de privacidad adversarial, el 11 oct 2026; D17, crear, renombrar, mover y duplicar ficheros sueltos, el 12 oct 2026; D18, un ID nuevo del JDex y la auditoría Johnny.Decimal, y D19, mover a un ID del JDex, el 19 oct 2026; D20, login con Sumego, el 21 oct 2026; D21, conector remoto multiusuario, el 3 nov 2026; D25, ediciones en notas de espacio con `merged`, el 9 nov 2026)

| # | Decisión | Motivo / descartes |
|---|---|---|
| D1 | **Dispositivo propio**: proceso Node que se vincula a la biblioteca como un dispositivo más por el flujo de aprobación, con su propia SQLite y el MISMO motor de sync de Hebra. Transporte MCP: **stdio** primero; conector remoto más adelante (D6). | El sync va cifrado de punta a punta: el relé de `app.lumbre.pro` no puede leer notas. Descartados: leer la SQLite del contenedor del Mac y un MCP en el servidor de Lumbre (este último, revocado por D6). |
| D2 | **v1 = leer y crear**: listar, buscar (FTS), leer notas, etiquetas, carpetas, enlaces y backlinks; crear nota nueva y añadir texto al final de una existente (**ampliado el 10 oct 2026**, decidido por delegación de David tras el audit de robustez del escritor, que vio un append duplicado al reintentar tras un despliegue o un SIGKILL del escritor: `hebra_append_to_note` acepta un `operationId` **opcional** y con él es idempotente, en el mismo registro y con la misma maquinaria que `hebra_edit_note` y `hebra_add_attachment`; sin él, cada llamada añade, como siempre). **Ampliada el 28 sep 2026** («me parecen ok tus decisiones del mcp. adelante con ellas»): 1) el MCP puede modificar notas existentes; 2) por **sustituciones puntuales** `{find, replace}` sobre la revisión leída, nunca reescribiendo el cuerpo entero (renombrar = editar el H1); 3) primer lote = edición + organización (mover nota, favorita, archivar/desarchivar; las carpetas, ver 5); papelera y versiones entraron el 30 sep (ver 6), y los adjuntos, en solo lectura, también (ver 7), y **nunca** purga nada irreversible; 4) nunca mueve una nota a una carpeta privada ni le pone una etiqueta privada, por ninguna vía: se rechaza sin escribir y con el mismo error que un destino inexistente; 5) **opción A** (28 sep 2026): crear, renombrar y mover carpetas quedan **fuera** del MCP, porque sus errores revelarían carpetas privadas (`folder_name_taken` delataba una hermana privada; renombrar o mover una carpeta con una privada dentro respondía distinto); las carpetas se crean desde la app Hebra, y el MCP solo mueve notas a carpetas que ya existen (**sustituido en parte por D9**, 3 oct 2026: crear y renombrar carpetas visibles sí, con un error único decidido desde la configuración; mover y borrar carpetas siguen fuera); 6) **papelera y versiones** (30 sep 2026, «acepto tus recomendaciones»; **ampliada por D10**, 9 oct 2026: también los ficheros sueltos van a la papelera y salen de ella, con su propia regla de privacidad): el MCP manda una nota visible a la papelera, la saca y lista la papelera, pero **nunca** purga, vacía la papelera ni borra nada de forma irreversible; en la papelera rige el mismo filtro (una nota de carpeta privada o subcarpeta, también si la carpeta ya se borró, o con etiqueta privada o descendiente no aparece, y mandarla o sacarla responde `not_found`, igual que una inexistente), y restaurar nunca deja una nota en una carpeta que el cliente no ve. Lista y lee las versiones anteriores de una nota visible, y restaurar una versión es una **edición nueva** con el mismo control de concurrencia que `hebra_edit_note` (revisión leída; choque = copia de conflicto visible); una versión cuyo cuerpo lleva una etiqueta privada no se devuelve ni se restaura (misma respuesta que una inexistente, regla 4). Las demás herramientas siguen sin devolver notas de la papelera; 7) **adjuntos en solo lectura** (30 sep 2026, tercer lote de D2; **sustituido en parte por D9**, 3 oct 2026: añadir un adjunto a una nota visible sí; borrar y cambiar adjuntos siguen fuera): el MCP lista y lee los adjuntos de una nota visible y **nunca** añade, borra ni modifica ninguno; una nota oculta o un adjunto de una nota oculta responde `not_found`, igual que uno inexistente; como mucho **5 MiB** descifrados por adjunto (si no, `attachment_too_large` con el tamaño, sin bajar más de lo necesario cuando el tamaño se sabe antes); solo PNG, JPEG, GIF, WebP, PDF, texto plano, Markdown, CSV y JSON, decidido por el contenido y el descriptor del motor, no solo por la extensión (si no, `attachment_type_not_allowed`); las imágenes salen como contenido `image`, el texto como texto y el PDF como recurso embebido, nunca con rutas locales, URLs de blob ni URLs permanentes. Un choque con una edición produce una copia de conflicto visible, como en Bear. | El motor ya hace la copia de conflicto (§7 de la spec de Hebra) y ya permitía editar (`noteSave` con `expectedLocalSeq`/`baseBodySha256`). |
| D3 | **Ve toda la biblioteca salvo** carpetas o etiquetas marcadas como privadas en la configuración del MCP. El filtro vive en el MCP y se aplica antes de devolver nada a la IA. | |
| D4 | **Cuándo** (revisada el 26 sep 2026): **BEAR-22 queda cerrada** por decisión de David (la biblioteca actual es de prueba y la va a reimportar desde Obsidian). Se hacen **todos los lotes ya**, en orden L0 → L1 → L2 (en cuanto Lumbre despliegue L2a) → L3 → L4. Objetivo: que David use Hebra en serio con el MCP cuanto antes. | La versión anterior esperaba a BEAR-22 para todo lo que cambiara el sync o el vínculo en Hebra. |
| D5 | **Repo**: hebra-mcp es público y consume Hebra (privado, sin licencia) por submódulo fijado a un SHA, sin versionar código de Hebra. | Descartados: hacer hebra-mcp privado y publicar el núcleo de Hebra con licencia. |
| D6 | **Conector remoto** (26 sep 2026): hebra-mcp tiene que funcionar como conector remoto de claude.ai (web, móvil, sesiones en la nube), y **corre en el servidor de Lumbre**, en un contenedor aparte. stdio sigue funcionando en local. Diseño en §12. | Revoca el descarte de D1: ese servidor guarda las claves de la biblioteca y puede leer las notas (quien tenga root en él). Descartados: una máquina de casa (Fedora o Mac) publicada con Tailscale Funnel, que mantenía el cifrado de punta a punta pero solo funcionaba con esa máquina encendida. |
| D7 | **Autenticación del conector remoto** (revisada el 28 sep 2026): conservar el OAuth público de Hebra MCP y usar login y consentimiento de Lumbre para aprobar la biblioteca ya emparejada. | Sustituye la decisión del 26 sep de usar un secreto del dueño. El login no entrega la clave de biblioteca ni reasocia otra biblioteca. |
| D8 | **Mejoras de paginación y adjuntos** (2 oct 2026): 1) caché de introspección de 30 s (por familia de token); 2) paginación de versiones (limit 1-200, def. 50) y adjuntos (limit 1-200 opcional); 3) lectura de adjuntos de texto por tramos (offset, maxChars 1–100 000, def. 100 000, con totalChars, truncated y nextOffset). Riesgo aceptado: la ventana de 30 s vale para toda revocación hecha en Lumbre (concesión, biblioteca o dispositivo Blob V2), y con Lumbre caído una entrada vigente sigue dando acceso hasta 30 s. El refresh nunca usa la caché. | Medidas de escala y usabilidad. |
| D9 | **Carpetas y adjuntos** (3 oct 2026, «te autorizo a hacer todo lo que te pida hebra», a petición de la sesión de Hebra, que necesita replicar la estructura de carpetas de Obsidian y subir capturas PNG de audits). Sustituye en parte los puntos 5 y 7 de D2: 1) el MCP **crea y renombra carpetas** visibles (`hebra_create_folder`, `hebra_rename_folder`); **mover y borrar carpetas siguen fuera**; 2) la privacidad de una carpeta se decide **con la configuración, antes de mirar el motor**: una ruta resultante que es una carpeta privada configurada (o queda debajo de una), renombrar una carpeta que tiene una privada configurada debajo (una ruta configurada por debajo de la suya, no lo que haya en el árbol: corregido por M4 de D16), o cualquier choque de nombre con algo no visible responden el mismo `folder_unavailable`, exista o no esa carpeta; `folder_name_taken` solo sale con una hermana VISIBLE; crear es idempotente (una visible con ese nombre bajo ese padre se devuelve con `created: false`) y renombrar al nombre que ya tiene no escribe; 3) el MCP **añade un adjunto** a una nota visible (`hebra_add_attachment`), con los MISMOS tipos y el mismo tope de 5 MiB que la lectura (decisión 7), guardado con `blobPut` del motor y referenciado al final del cuerpo como `![[sha256:H\|nombre]]` por la vía de `hebra_append_to_note` (copia de conflicto si choca) con la idempotencia de `hebra_edit_note` (`operationId`); sube al relé con la ronda de sync (Blob V2), así que nunca queda un blob sin una nota que lo referencie; **borrar y cambiar adjuntos siguen fuera**. | La opción A sacaba las carpetas del MCP porque sus errores revelaban carpetas privadas; con un error único decidido desde la configuración ya no las revelan. |
| D10 | **Ficheros sueltos** (9 oct 2026, «adelante con las tres»; antes, por la sesión de Hebra de Fedora, que necesitaba mandar ficheros sueltos a la papelera: «pidele a la sesión en el mac de hebra-mcp que lo haga»). Amplía la decisión 6 de D2 a los ficheros sueltos de la biblioteca (la tabla `files` de Hebra: un `.base`, un PDF que no cuelga de una nota): 1) el MCP **lista** los ficheros sueltos (`hebra_list_files`), **manda uno a la papelera** (`hebra_trash_file`) y **lo saca** (`hebra_restore_file`); 2) **nunca purga** un fichero ni lo borra de forma irreversible, y **leer su contenido, crearlo, renombrarlo, moverlo o reemplazarlo siguen fuera** (**ampliado por D15**, 10 oct 2026: leer su contenido y reemplazar el texto de uno sí; y **por D17**, 12 oct 2026: crearlo, renombrarlo, moverlo y duplicarlo también; purgarlo sigue fuera; y **por D28**, 21 nov 2026, leer, crear y editar por lotes `.ods` y `.odp` (sin reemplazar el fichero entero, que sigue siendo solo de texto)); 3) privacidad (decisión técnica del orquestador, que aplica a los ficheros las reglas 4 y 6 de D2 y cierra ante la duda): un fichero está oculto **(a)** si su carpeta es privada o subcarpeta, también si la carpeta ya se borró (se sube por las lápidas como en la papelera de notas), o **(b)** si lo enlaza alguna nota oculta, viva o de la papelera, por su nombre o por el SHA-256 de sus bytes; la regla es la misma para los vivos y para los de la papelera, se aplica en la herramienta y otra vez en el escritor, y un fichero oculto responde `not_found`, igual que uno inexistente; restaurar nunca deja un fichero en una carpeta que el cliente no ve; 4) sin `operationId`: mandar y sacar son idempotentes por estado, como `hebra_trash_note`. | Los ficheros sueltos estaban fuera de v1 (§10, «Después de v1»). Coste asumido de la regla (b): oculta de más con homónimos (un fichero visible que se llama igual que otro enlazado desde una nota oculta tampoco sale). |
| D11 | **Notas por apartados** (9 oct 2026; alcance de David en la tarea de Lumbre «hebra-mcp: leer y escribir una nota por apartados, sin traer la nota entera», con la orden «haz […] y sube»; el diseño, de Claude). Motivo: una nota de decisiones real ocupa 43 700 bytes y 8 apartados, y registrar una decisión costaba tres llamadas con la nota entera en el contexto (leerla, `hebra_edit_note` y un `hebra_search` para comprobar que el texto entró, porque la escritura respondía «saved» sin prueba). Criterio: registrar una decisión en un apartado con DOS llamadas pequeñas (esquema de la nota y añadir al apartado), sin que el cuerpo entero pase por el contexto del cliente y con la respuesta de la escritura como prueba de lo guardado. 1) **Apartado** = un encabezado ATX y todo lo que sigue hasta el siguiente de nivel igual o menor o el final (subapartados incluidos); no cuentan las líneas del frontmatter inicial ni de los bloques de código cercados, y los encabezados Setext (subrayados con `===` o `---`) **no** son apartados (límite deliberado: menos falsos positivos al escribir). Títulos comparados como `normalizedHeading` de Hebra (NFKC, recortados, espacios colapsados, minúsculas); el analizador es código propio de hebra-mcp (`src/store/sections.ts`), no importa el de Hebra. 2) `hebra_read_note` y `hebra_append_to_note` aceptan `heading?` y `headingOccurrence?`; la herramienta nueva `hebra_note_outline` da el esquema (títulos, niveles, líneas y tamaños, sin cuerpo). 3) Un título ambiguo no se adivina: `ambiguous_heading` con los candidatos, y se elige con `headingOccurrence`. 4) Las escrituras devuelven **prueba de lo guardado** leída del cuerpo guardado, no un eco de la entrada (`appended`, `applied`, `totalChars`, `revision`). 5) `hebra_search` devuelve el apartado más interno del fragmento (`heading`). 6) Privacidad sin cambios: ninguna regla nueva; una nota oculta responde `not_found` también con `heading`, y ningún título de apartado ni texto de nota entra en un log. 7) **Ampliada el 10 oct 2026** (decidido por delegación de David, con la ampliación de D2 del mismo día): con `operationId`, el reintento de `hebra_append_to_note` devuelve la prueba de lo guardado anotada en el registro (la de la primera vez) con `replayed: true`, sin volver a escribir; si el registro se quedó a medias (`started`) y el cuerpo es el que se iba a guardar, `revision` y `totalChars` del cuerpo actual, sin `appended` (no consta dónde quedó el texto). **Ampliada el 11 oct 2026** (tarea c106e726, por el audit de la skill con un modelo pequeño): `hebra_add_attachment` acepta `heading` y `headingOccurrence` y deja la referencia al adjunto al final de ese apartado (subapartados incluidos) con la misma regla y los mismos errores que `hebra_append_to_note` (`heading_not_found`, `ambiguous_heading` con `candidates`, `note_locked`; `headingOccurrence` sin `heading`, `invalid_input`); el apartado va en la huella del `operationId` y la salida trae `placed` (`line`, `heading`); con `heading` el reenvío usa una op propia del socket (`addAttachmentInSection`) para fallar cerrado: un escritor anterior la rechaza antes de escribir y el lector responde `writer_outdated`, con la nota sin tocar (antes se pensó ignorar el apartado y avisar, pero la referencia ya estaría al final de la nota); un apartado que acaba dentro de un bloque de código sin cerrar solo se cierra si es el último de la nota, si no `invalid_input`. | Descartado: partir la nota en varias o reservar marcadores de apartado (cambiaría el contenido del usuario). Descartado: Setext y apartados por HTML o negritas (ambiguos y fáciles de escribir sin querer). Coste asumido: una nota con dos apartados del mismo título obliga a elegir por `headingOccurrence`. |
| D12 | **Ficheros de trabajo con vuelta** (10 oct 2026, decidido por David; tarea D de Lumbre c4f2fd52, sobre la sonda de la opción D del audit `2026-10-10-sqlite-o-markdown.md` de Hebra): `hebra-mcp checkout`, `apply` y `undo`, más `status` y `diff` de consulta, como subórdenes LOCALES del mismo dispositivo emparejado que `serve` (§13). 1) SQLite sigue mandando: los `.md` son una copia de trabajo y vuelven solo con `apply`. 2) **Excepción a D2 solo en esta vía local**: `apply` y `undo` reescriben el cuerpo entero comprobando la base (`baseBodySha256` del motor; en la rama de conflicto, con un `expectedLocalSeq` que nunca coincide, §13.4), con instantánea forzada antes y el cuerpo base guardado por lote. Las herramientas MCP, por stdio y en el conector remoto, siguen por sustituciones y no ganan ninguna escritura nueva (D14, el mismo día, añade `hebra_replace_in_notes`: sustituciones en lote que simula y calcula el escritor, aplicadas con el turno de `replaceBody`; el agente nunca manda un cuerpo entero). 3) D3 se aplica: lo privado no sale en `checkout` ni se puede devolver una nota que lo sea o lo pasaría a ser. | Coste para un agente local igual al de editar ficheros sueltos (AC7 de la sonda, ronda 2: 0,95× en tokens) sin cambiar quién manda. Descartado para la vía local: traducir el diff a sustituciones como la vía remota (frágil al mover apartados, y una reescritura grande serían varias llamadas sin atomicidad por nota). |
| D13 | **`hebra_grep` y lectura por líneas** (10 oct 2026, decidido por David; tarea F1 de Lumbre 0cc70688, la fase F1 del plan del audit `2026-10-10-sqlite-o-markdown.md` de Hebra). **Reabre el descarte de D11**, que solo dejaba leer una parte de una nota por apartados. Motivo: buscar un texto exacto o un patrón en toda la biblioteca y leer solo lo que rodea cada coincidencia, sin traer notas enteras al contexto (una nota de 1 MB son unos 290 000 tokens y la biblioteca, millones: el grep se hace donde están los datos). Aceptación: grep sobre unos 20 MB en el servidor por debajo de 1 s, y una nota privada nunca sale en resultados ni en recuentos. 1) `hebra_grep` (§5): literal o expresión regular de JavaScript, línea a línea, sobre el cuerpo de las notas visibles; por coincidencia, la nota, el número de línea, la columna, la línea (recortada a un tope), las líneas de contexto pedidas y `heading` (el apartado más interno, con el analizador de D11); filtros de carpeta (con subcarpetas), etiqueta y mayúsculas; paginación con cursor; topes de resultados, de tiempo y de tamaño, con un corte explícito (`cutoff`) y un cursor para seguir. 2) `hebra_read_note` acepta `lines: {from, to?}` con la numeración de la nota entera, la de `hebra_grep` y `hebra_note_outline`; con `heading`, `invalid_input`. 3) D3 sin reglas nuevas, y además sin delatar nada por los números: solo se lee el cuerpo de las notas visibles y sin bloquear, y ninguna salida lleva un recuento, ni el plazo ni el corte dependen de las ocultas (§6.3). 4) Expresiones regulares en un hilo aparte que se mata al agotarse el plazo; si no termina ni una nota, `pattern_too_slow`. 5) Prefiltro con el índice de subcadena de Hebra (H5, §8) cuando el patrón tiene un trozo literal obligatorio de tres caracteres o más y el índice está completo; se comprueba siempre sobre el cuerpo. Medido (10 oct 2026, este Mac, `npm run perf:grep`): 4 064 notas y 20 976 723 caracteres de cuerpo, la peor de tres llamadas por consulta entre 8 y 118 ms en dos pasadas, con índice y sin él (§5). | Descartado: restringir la sintaxis de las expresiones regulares (no hay una regla que aparte las catastróficas sin rechazar expresiones normales) y el motor lineal de V8 (experimental y con una bandera de todo el proceso). Descartado: líneas relativas al apartado con `heading` (no casarían con las de `hebra_grep` ni con `line` de `hebra_note_outline`). Coste asumido: el plazo puede cortar una página aunque queden coincidencias (con `cutoff` y cursor), y una nota editada entre dos páginas puede repetir o saltarse líneas. |
| D14 | **`hebra_replace_in_notes`, sustitución en lote** (10 oct 2026, decidido por David; tarea F3 de Lumbre db978cf0, la fase F3 del plan del audit `2026-10-10-sqlite-o-markdown.md` de Hebra; el diseño, de Claude, dentro de lo que fijó la tarea). **Amplía D2** (sustituciones puntuales, nota a nota) a un lote, para los agentes remotos: T1 y T3 del audit en 2-3 llamadas. Aceptación de la tarea: reintentar no duplica; un choque deja copia de conflicto; ninguna nota privada entra en el plan, en los recuentos ni en el informe (D3); AC5 (un corte a mitad no duplica nada, el informe dice qué entró y repetir completa lo pendiente) y AC6 (el cuerpo base de cada nota devuelta se conserva y un lote entero se puede deshacer, sin depender de las versiones automáticas, que van de 5 en 5 minutos). 1) **Una herramienta con `mode`**: `simulate` (obligatorio: no escribe ninguna nota, guarda un plan y devuelve `planId` y lo que cambiaría), `preview` (más páginas del plan), `apply` (`planId` + `operationId`: aplica SOLO lo simulado) y `undo` (`planId`). 2) **Patrón**: el de `hebra_grep` (D13), con sus reglas, topes y plegado; el reemplazo, literal o, con expresión regular, `$1`…`$99`, `$<nombre>`, `$&` y `$$`, y nada más (un `$` que no sea de esos es `invalid_input`). Las tareas que el reemplazo marca o desmarca se colocan como en el editor (`reorderToggledTasks`, decisión del 4 oct 2026). 3) **El plan vive en el escritor**, en dos tablas propias de `library.sqlite` (como el registro de operaciones): por nota, el SHA-256 del cuerpo base y del resultante y el cuerpo resultante ENTERO; aplicar escribe ese cuerpo y nunca vuelve a ejecutar la expresión. Ligado a la biblioteca y, para `preview` y `apply`, a la configuración de privados con que se simuló (con otra, `plan_not_found`); `undo` vale con cualquier configuración que se pueda resolver, porque cada nota se vuelve a comprobar en su turno con la de ahora (decidido por la sesión principal en la revisión del 10 oct 2026). Se aplica la primera hora (`plan_expired`); sin aplicar, se borra a las 24 h; como mucho 20 planes sin aplicar y 50 000 000 de caracteres de resultados entre todos (al guardar uno que lo pasaría, caen los más antiguos sin aplicar; nunca uno aplicado o a medias). Los caducados se purgan al empezar cada operación de plan, al pasar a escritor y en cada `checkWriter` (30 s), en un turno corto. 4) **Aplicar**, nota a nota en su turno del escritor (el turno de `replaceBody` de D12: es la vía que escribe el cuerpo entero, pero el cuerpo es el que calculó el escritor al simular, nunca uno que mande el agente): privacidad con la fila de ese momento (oculta, borrada o en la papelera: no se toca ni se nombra); «ya estaba» (el cuerpo ya es el resultante: no escribe, y es lo que hace repetible un corte); base (se guarda el cuerpo base en el plan, instantánea forzada `noteVersionSnapshot` y guardado); cambió (copia de conflicto con el resultado, como `hebra_edit_note`, y una sola aunque se reintente). Un `operationId` por plan, en el registro compartido. Un `apply` cortado se reanuda con el mismo `operationId` solo durante la hora desde que empezó (después, `plan_expired`: lo que entró se deshace y el resto se simula otra vez; un lote que se completa días después sorprendería más que uno que se queda a medias y lo dice). Deshecho, repetir `apply` responde lo anotado con `complete: true` y `undone: true`. 5) **Deshacer**, durante 7 días desde que se aplicó: vuelve a la base lo que sigue como lo dejó el lote (con instantánea antes), no toca lo cambiado después y lo lista, y manda a la papelera las copias de conflicto que CREÓ el lote y siguen igual (una que reutilizó de otro plan o de los ficheros de trabajo no se toca). Con plazo por llamada, como `apply` (`complete: false` y repetir). Pasados los 7 días, el plan queda como lápida sin cuerpos y deshacer responde `plan_expired` (30 días; después, `plan_not_found`). Sin confirmación explícita: la vuelta atrás caduca sola. 6) **Topes**: 200 notas por plan, 5 000 000 de caracteres de cuerpos resultantes por plan, 1 000 000 por nota (comprobado mientras se construye el resultado, en el hilo principal y en el de la expresión: uno más grande se deja de construir y sale en `skipped` como `too_large`), 2 s de recorrido en la simulación (como el grep; mirado también dentro de una nota, cada 1 024 líneas), 100 000 caracteres por página y 20 s por llamada a `apply` y a `undo`. Un plan con corte SÍ es aplicable, pero solo lo simulado: `continueAfter` sigue el ámbito en otra simulación. 7) **Privacidad**: el plan solo mira notas visibles y sin bloquear, y no cuenta nada de las demás; una nota cuyo resultado tendría una etiqueta privada (regla 4 de D2) no entra en el plan, sin decir por qué, como una que no existe. | Descartado: dos herramientas (simular y aplicar por separado), que no aportan nada que no dé `mode` y duplican el contrato. Descartado: guardar el plan en memoria (rompía AC5 tras un reinicio o un relevo del escritor) y volver a ejecutar la expresión al aplicar (podría no dar lo simulado, y otra vez el riesgo de una expresión que cuelga, ahora dentro de un turno de escritura). Descartado: «cambiada, no se toca» como respuesta a un choque (la tarea pide copia de conflicto). Descartado: rechazar el plan entero si el resultado lleva una etiqueta privada (delataría la etiqueta igual y además bloquearía las notas visibles). Coste asumido: los cuerpos resultantes y los base se guardan en claro en `library.sqlite` hasta que caducan, como el resto de la biblioteca local. |
| D15 | **Leer ficheros sueltos y reemplazar el texto de uno** (10 oct 2026, decidido por David; tarea F2 de Lumbre 895e336b, fase F2 del plan del audit `2026-10-10-sqlite-o-markdown.md` de Hebra; el diseño, de Claude, dentro de lo que fijó la tarea). **Amplía D10**, que dejaba fuera leer el contenido de un fichero suelto y reemplazarlo. Aceptación de la tarea: un `.base` (YAML de Obsidian Bases) leído, editado y verificado de ida y vuelta; rechazo si el fichero cambió por debajo; la privacidad de D10 (§6.3) se mantiene, con un oculto respondiendo `not_found` igual que uno inexistente al leer y al sustituir, comprobado en la herramienta y otra vez en el escritor. 1) **`hebra_read_file`** (§5): el contenido de un fichero suelto VIVO y visible, con los tipos y el tope de los adjuntos (decisión 7 de D2, decididos por el contenido): imágenes PNG, JPEG, GIF y WebP como contenido `image`, PDF como recurso embebido (URI opaca `hebra-file:<sha256>`), texto como texto por tramos de 100 000 caracteres, hasta 5 MiB; el texto incluye, además de los tipos de los adjuntos, el YAML (`.base`, `.yaml`, `.yml`, como `text/yaml`, que es como guarda Hebra un `.base` desde su editor de Bases); lo demás, `file_type_not_allowed`. Devuelve el `sha256` de los bytes (§6.3: es el de un fichero que se ve y cuyo contenido sale entero). Uno de la papelera no se lee (`not_found`, como una nota de la papelera). 2) **`hebra_replace_file_text`**: el contenido ENTERO nuevo (`text`) sobre `expectedSha256`, con `operationId`. Contenido entero y no sustituciones `{find, replace}`: un fichero suelto no tiene revisiones, copias de conflicto ni versiones en Hebra, así que la única base es el hash de los bytes leídos, y con él el reemplazo entero es exacto; el motor la comprueba en la transacción del reemplazo (`fileReplace(id, sha, expectedSha256)`, `file_stale`: la vía con la que el editor de Bases de Hebra guarda un `.base`, `writeObsidianBaseFile`). Si no casa, `file_changed` sin escribir; si el fichero ya tiene ese contenido, `outcome: "already"` sin escribir. Solo ficheros de texto (por el contenido, `file_type_not_allowed`) y hasta 1 000 000 bytes, el texto nuevo y el fichero que se reemplaza (`file_too_large`). Prueba de lo guardado: `sha256` y `byteLength` leídos del almacén tras escribir (el hash de la fila y los bytes de ese blob) y `previousSha256`. Idempotencia en el registro compartido (`hebra_mcp_operations`, huella propia `replaceFileText`): mismo `operationId` y misma petición, lo anotado con `replayed: true`. 3) **Volver atrás**: como Hebra no guarda versiones de los ficheros sueltos, el escritor guarda el TEXTO anterior (con su BOM, para volver a los mismos bytes) en una tabla propia de `library.sqlite` (`hebra_mcp_file_previous`, como el registro de operaciones: no viaja por sync) en el mismo turno y antes de reemplazar, 7 días (como deshacer un lote de D14), con un tope de 200 entradas y 50 000 000 bytes (al pasarlo, caen las más antiguas); `hebra_replace_file_text` con `undoOperationId` en vez de `text` lo vuelve a escribir como un reemplazo más, con su base y su `operationId`. 4) **Privacidad**: la regla de D10 sin cambios, también en la papelera y en las carpetas ya borradas, en la herramienta y otra vez en el escritor dentro del turno en que escribe; además, el contenido nuevo no puede dejar el fichero oculto por la regla (b) (si una nota oculta enlaza esos bytes por su SHA-256, `not_found` sin escribir, como la regla 4 de D2 con una etiqueta privada). 5) `notAllowed` pasa a `file_purge_create_rename_move` (desde D17, `file_purge`); los límites nuevos, en `limits.readFile` y `limits.replaceFileText`. 6) **Revisión del 10 oct 2026** (hallazgos del coordinador sobre 564a6e3): **M1**, deshacer exige además que el fichero siga con el hash que escribió el reemplazo que se deshace (`next_sha256` de `hebra_mcp_file_previous`, guardado en la misma sentencia que el texto anterior, antes de `fileReplace`, y sin depender del registro de operaciones, que caduca a las 24 h); si no, `file_changed`: un cambio posterior (una vista añadida desde Hebra) nunca se pisa al deshacer, aunque el agente haya releído la base. Una fila de antes de la columna no se puede deshacer. **M2**, BOM: `hebra_read_file` devuelve el texto sin el BOM (U+FEFF) y el `sha256` de los bytes con él; al reemplazar, si el fichero empieza por EF BB BF y el texto nuevo no empieza por U+FEFF, se le antepone antes de calcular el hash (devolver lo leído es `already`, y un CSV no pierde la marca con la que Excel reconoce el UTF-8); un texto que ya empieza por U+FEFF no lleva otro. **N1** (decidido por la sesión principal): `hebra_replace_file_text` pasa a `destructiveHint: true` (sobrescribe un fichero entero que Hebra no versiona y la vuelta atrás solo vive en una tabla local), `idempotentHint` sigue en `true`. **B1**: un tamaño ya sabido de más de 1 000 000 bytes da `file_too_large` sin bajar ni leer los bytes. **B2**: un `undoOperationId` cuya copia ya cayó (por el tope o por los 7 días) responde `invalid_input`, igual que uno equivocado o de otro fichero, para no decir si ese `operationId` tocó otro fichero (que puede ser oculto); la tabla de errores de §5 y la skill lo explican. **B4**: no se valida que un `.base` sea YAML antes de escribirlo: hebra-mcp no tiene un analizador de YAML entre sus dependencias (Hebra usa el paquete `yaml`, que aquí sería una dependencia nueva) y escribir uno no es barato; la skill pide releer el fichero y comprobarlo en Hebra. | Descartado: sustituciones `{find, replace}` (sin revisión ni copia de conflicto no aportan seguridad sobre la base por hash, y un `.base` se reescribe entero también en Hebra). Descartado: reemplazar ficheros que no son de texto (una imagen o un PDF reemplazados por un agente no se pueden revisar en el contexto) y crear, renombrar o mover ficheros (fuera de la tarea; los trajo D17, 12 oct 2026). Matiz de D28 (21 nov 2026): `.ods` y `.odp` se editan por lotes con sus herramientas de edición, no con `hebra_replace_file_text`, que sigue siendo solo para texto; su deshacer es otra tabla (`hebra_mcp_document_undo`), no la de `hebra_mcp_file_previous`. Descartado: depender de que el motor no borre los bytes viejos para volver atrás (sin referencia, son un detalle del motor, no un contrato). Coste asumido: el texto anterior se guarda en claro en `library.sqlite` 7 días, como los cuerpos base de D14; rechazar un contenido que una nota oculta enlaza por hash confirma, a quien adivine esos bytes exactos, que hay una nota oculta con ellos (el mismo coste que la regla 4 de D2 con una etiqueta privada). |
| D16 | **Cierre del audit de privacidad adversarial** (11 oct 2026; tarea de Lumbre d2f7f4f1 sobre el audit del 10 oct 2026, nota «2026-10-10 - Audit de privacidad adversarial de hebra-mcp» de Hebra 21.13/40; la variante de los ficheros de A1, decidida el 10 oct 2026 por delegación de David; M5 y B1, por la sesión principal). Amplía D3, D9 y D10 sin abrir ninguna vía nueva; el detalle, en §6.3: 1) con etiquetas privadas configuradas, toda nota **bloqueada** se oculta, viva o en la papelera (no deriva etiquetas y el MCP no puede leer su cuerpo), y mientras exista alguna nota bloqueada oculta se ocultan los ficheros sueltos que se pueden incrustar por su nombre (opción cerrada); 2) una nota **viva** cuya carpeta guardada es una lápida, o aún no ha llegado por sync, se juzga subiendo por las lápidas como en la papelera, y se oculta si la subida no resuelve; 3) hebra-mcp **recuerda** a qué carpetas resolvió cada ruta privada configurada (tabla propia `hebra_mcp_private_folders` de `library.sqlite`) y oculta la unión con las de la ruta de ahora; quitar la ruta de la configuración la olvida; 4) `serve` relee `config.json` cuando cambia y aplica la nueva en la misma llamada; uno que no se puede leer deja toda herramienta en `privacy_config_unresolved`; 5) `hebra_links`, el cursor de `hebra_list_versions`, `conflictOf`, `hebra_rename_folder` y los adjuntos responden igual con lo oculto que sin él (M1 a M4 y M6); 6) las versiones escritas mientras la nota estaba en una carpeta privada **siguen saliendo** si la nota es visible hoy: el motor no guarda la carpeta de cada versión (límite aceptado); 7) **revisión de Codex** (11 oct 2026, decisiones de la sesión principal): la visibilidad se decide sobre la fila que se devuelve, recomprobando después de leer con filtro y sellos de una misma transacción (C1, C2; sustituido por la puerta final del punto 8), y una escritura cuya nota pasó a oculta en la ronda de después responde `not_found` aunque escribiera (C3); la reutilización de copias de `apply`, los informes de `hebra_replace_in_notes`, el cursor de `preview` y el de `hebra_grep` no nombran ni cuentan lo que ya es oculto (C4, C5, C6, C9); `config.json` con una sola recarga en vuelo, la huella publicada con la configuración instalada, y bloqueo de toda entrada que exista y no se lea, también por permisos (C7, C8); un `operationId` de algo ya oculto cuenta como nunca usado (C12); y quedan como límites documentados la secuencia global de `versionId` (C10) y la latencia de derivar versiones privadas de una nota visible (C11); 8) **2.ª revisión de Codex** (11 oct 2026, tarea de Lumbre d64e187e, diseño de la sesión principal; 29 casos en `test/privacy/codex2-*.test.ts`): la recomprobación de C1 y C2 por herramienta, con el filtro del principio y `updated_at` como sello de las listas, dejaba pasar lo que pasa a privado durante la llamada sin tocar la fila (una carpeta antecesora, `config.json`, la memoria de carpetas) y lo que se leía o se calculaba después (apartados, tamaños, errores como `note_locked`, cursores, recuentos, informes tras la ronda); la sustituye una **puerta final** común (`src/server/privacy-gate.ts`, §6.3 «Cuándo se evalúa») por la que pasan toda respuesta y todo error de toda herramienta: espera la recarga de `config.json` en vuelo (ilegible, `privacy_config_unresolved`), construye en UNA transacción el filtro entero de ahora y juzga contra él lo que usó la respuesta, con `local_seq` como sello; si algo cambió o ya no se ve, repite la llamada entera, como mucho 3 veces, y al agotarlas responde el estado fresco (lista vacía o `not_found`), nunca lo leído; las escrituras que escribieron no se repiten y su informe se filtra tras la ronda (también el de `hebra-mcp apply`, originales incluidas, con la configuración releída); los cursores solo llevan posiciones de lo devuelto (el de `preview`, la clave de la última nota devuelta, y el `continueAfter` de la simulación va detrás de la última nota mirada). Con la **3.ª revisión de Codex** (13 casos en `test/privacy/codex3-*.test.ts`) y una revisión independiente: lo usado se declara desde que se decide, también para un error; un rechazo (nada escrito) declara sus objetos y pasa por la puerta sin repetir la escritura; se declaran la nota del registro de un `operationId` (`operation_id_reused`), la siguiente visible que decide que haya cursor (`hebra_grep`, `preview`), todas las notas de un plan (`planNotes`, `planMatches`) y las etiquetas que se enseñan; la configuración tiene que ser la misma en la llamada, al empezar la puerta y después de su transacción (si no, se repite: versiones antiguas y etiquetas que acaban de pasar a privadas); una respuesta sin nada declarado también comprueba que la configuración resuelve; una simulación descartada borra su plan; y el estado fresco no se marca. Coste medido: +1,1-1,6 ms en la mediana de `hebra_read_note` y unos 6 ms menos en la de `hebra_search` con 3 000 notas (§6.3). Siguen como límites aceptados C10, C11, el id opaco del log tras la ronda (§6.4) y B1, y uno nuevo, el **punto de linealización** (decisión de la sesión principal, 11 oct 2026): la transacción final de la puerta; una respuesta refleja el estado de privacidad de ese instante, y un cambio de privacidad (config, mover, etiquetar, bloquear, sync) que ocurre DESPUÉS de esa transacción equivale a que llegó después de la respuesta: no es un incumplimiento y no se persigue (esa ventana no se puede cerrar en ningún diseño). | Descartado para B1: anotar desde hebra-mcp la carpeta de cada versión (el motor también las crea en las rondas de sync, sin aviso) y ocultar las anteriores a una mudanza (el almacén no guarda cuándo se movió una nota). Descartado para los ficheros de A1: decidir por el nombre que incrustaba la bloqueada (va cifrado). Coste asumido: con una sola bloqueada oculta dejan de verse casi todos los ficheros sueltos; una nota cuya carpeta aún no ha llegado por sync no se ve hasta que llegue; unos bytes que una nota visible comparte con algo oculto no se leen como adjunto de la visible. |
| D17 | **Crear, renombrar, mover y duplicar ficheros sueltos** (12 oct 2026, decidido por David, por la sesión de Hebra: «que pueda crear bases» y «no solo crear, dale todos los verbos que necesite»; el diseño, de la sesión principal). **Amplía D10 y D15**, que dejaban fuera crear, renombrar y mover un fichero suelto. 1) **`hebra_create_file`** (§5): un fichero de TEXTO nuevo en una carpeta visible (`folder` o `folderId`; sin ellas, la raíz, como `hebra_create_note`), con `name` (las reglas del nombre de un adjunto y la del motor: 1–255 caracteres tras recortar, sin `/ \| [ ] \ #`, controles ni separadores de línea) y `text` (UTF-8, hasta 1 000 000 bytes, sin NUL ni suplentes sueltos, como `hebra_replace_file_text`). Solo con extensión `.base`, `.yaml`, `.yml`, `.json`, `.csv` o `.txt` (sin distinguir mayúsculas; otra, o ninguna, `file_type_not_allowed`); el tipo sale de la extensión, como lo lee `hebra_read_file` (`.base`, `.yaml` y `.yml`, `text/yaml`). Un texto que empieza como la firma de una imagen o un PDF, `invalid_input`. No valida el YAML (como B4 de D15) ni añade BOM. Un `.base` creado aquí sale en Bases de Hebra tras el sync: la app los encuentra por el sufijo, sin tocar la app ni el motor. 2) **`hebra_rename_file`**: otro nombre, en la misma carpeta; la extensión no cambia (comparada sin distinguir mayúsculas; otra, `invalid_input`); cualquier tipo (también un PDF o una imagen); el nombre que ya tiene, `outcome: "already"` sin escribir. 3) **`hebra_move_file`**: a otra carpeta visible (o la raíz), con el mismo nombre; cualquier tipo; si ya está allí, `already`. 4) **`hebra_duplicate_file`**: un fichero NUEVO con los mismos bytes (mismo `sha256`, el blob se comparte) y otro nombre de la misma extensión, en la carpeta del original o en otra visible; cualquier tipo, hasta 5 MiB (`file_too_large`); si los bytes no están en este dispositivo, los baja el escritor por la vía de `hebra_read_file` (`file_unavailable` si no se puede). Un `.ods` o `.odp` con ediciones de D28 que aún no tienen punto de control se copia con `ensureCheckpoint`, no con el `sha256` guardado (D28, protección 12). 5) **Comunes**: `operationId` obligatorio (≤ 200), idempotentes en el registro compartido `hebra_mcp_operations` con huella propia por acción (mismo `operationId` y misma petición: lo anotado con `replayed: true`, si lo que nombra sigue visible; distinta: `operation_id_reused`). Respuesta común `{id, name, folderPath, sha256, byteLength, mimeType, outcome: "saved" \| "already", replayed?, sync, syncError?}`, con `sha256` y `byteLength` leídos del almacén tras escribir. Pasan por el escritor único (op `looseFileWrite` de `writer.sock`, con la privacidad del lector) y por la puerta final (§6.3). **Nombre repetido**: el motor no lo impide, lo mira el MCP; si en la carpeta de destino hay un fichero suelto VIVO y VISIBLE con ese nombre (NFC y sin distinguir mayúsculas, lo que choca en macOS y en Obsidian), `file_exists` con el `id` de ese fichero, sin escribir; uno de la papelera no cuenta. 6) **Privacidad** (§6.3), en la herramienta y otra vez en el escritor dentro de la transacción en que escribe: origen (`id`) oculto, inexistente, lápida o en la papelera, `not_found`, todos igual (como `hebra_read_file`); carpeta de destino oculta (privada o subcarpeta, también la que solo oculta la memoria de carpetas privadas de D16) o inexistente, `not_found`, como `hebra_move_note`; un homónimo OCULTO nunca da `file_exists` (lo revelaría) y se ignora para esa regla; un resultado que quedaría oculto (nombre, carpeta y bytes) por la regla (b) de D10 (lo enlaza una nota oculta por nombre o por SHA-256) o por la variante de las bloqueadas de D16 (punto 1: existe una nota bloqueada oculta y el nombre se puede incrustar) se rechaza SIN escribir: `not_found` al renombrar, mover o duplicar (como D15 con el contenido) y un error único `file_name_unavailable`, sin detalles, al crear. 7) Anotaciones: las cuatro `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true` (por el `operationId`). 8) `notAllowed` pasa de `file_purge_create_rename_move` a `file_purge`; límites nuevos `limits.createFile` (`bytes` 1 000 000, `nameChars` 255, `extensions`) y `limits.duplicateFile` (`bytes` 5 MiB). | Descartado: purgar (D2: el MCP nunca purga; el fichero se manda a la papelera con `hebra_trash_file`). Descartado: cambiar la extensión al renombrar o duplicar (cambiaría cómo lo abre Hebra y Obsidian, y un `.base` dejaría de salir en Bases sin decirlo). Descartado: crear un `.md` (un Markdown con carpeta propia es una nota para Hebra: `hebra_create_note`), y crear ficheros que no son de texto (una imagen o un PDF hechos por un agente no se pueden revisar en el contexto). Matiz de D27 y D28 (21 nov 2026): `hebra_create_file` sigue siendo solo de texto; los binarios que crea el MCP son el original de un Office (D27) y los `.ods` y `.odp` (D28, con sus herramientas propias). Descartado: validar el YAML (como B4 de D15). Coste asumido: rechazar un nombre o unos bytes que quedarían ocultos confirma, a quien adivine el nombre exacto (o los bytes exactos), que una nota oculta lo enlaza, o que hay una nota bloqueada oculta (el mismo coste que D15 con el contenido y que la regla 4 de D2 con una etiqueta privada); y el motor admite dos ficheros con el mismo nombre en una carpeta, así que junto a un homónimo oculto se puede crear otro visible (no se avisa para no revelarlo). |
| D18 | **Un ID nuevo del JDex y la auditoría Johnny.Decimal** (19 oct 2026, decidido por David: «si, crea las notas y los proyectos», sobre el contrato cerrado con la sesión de jdex-manager; el diseño del lado de hebra-mcp, de la sesión principal). 1) **Reparto**: la lógica JD (qué número toca, el nombre de la nota y de la carpeta, la plantilla, las precondiciones de un plan, qué es un hallazgo) es del **motor puro de jdex-manager**, que hebra-mcp consume como submódulo público (MIT) en `vendor/jdex-manager`, fijado a un SHA e importado solo desde `src/jd/public.ts` (`src/jd.ts`); hebra-mcp pone el `LibraryPort` de ese motor sobre la biblioteca de Hebra (`src/store/jd-port.ts`), la privacidad, el escritor único, la idempotencia y las herramientas. El motor no se parchea desde aquí: lo que no encaja se cuenta a la sesión de jdex-manager. 2) **Alcance**: solo un ID nuevo dentro de una categoría que ya existe: la nota del JDex y, por defecto, la carpeta del ID (`hebra_jd_new_id`), y la auditoría en solo lectura (`hebra_jd_audit`). Fuera: categorías y áreas nuevas, hijos «+» y mover (mover carpetas sigue fuera del MCP, D2 y D9; mover a un ID lo decide David aparte). 3) **La regla del contrato**: lo privado no existe para el MCP. El puerto solo enseña al motor lo visible para quien pide (carpetas, notas vivas fuera de la papelera, cuerpos), y le da un único booleano de lo oculto, `hasHidden(categoría)`, calculado sobre los datos sin filtrar dentro del turno: verdadero si hay en el árbol de la categoría una carpeta oculta, o una nota o un fichero suelto vivo ocultos con el prefijo JD de la categoría; una carpeta oculta en cualquier parte con ese prefijo; una nota oculta, con ese prefijo, en el JDex QUE SE USA (no en otra carpeta); o ese JDex oculto (entonces para todas; si aún no hay JDex, cualquier `00.00` oculta, sin depender del orden de las carpetas). De las notas ocultas solo se leen los títulos, por SQL y sin el cuerpo, para que el tiempo de respuesta no dependa del tamaño de lo oculto. **Revisión de seguridad del 19 oct 2026** (sobre a4fac60): `jdexFolderId` (y el de `hebra_jd_audit`) solo vale si nombra una carpeta visible cuyo nombre lleva el prefijo `00.00` de algún sistema (`extractJdPrefix` del motor); si no, `jdex_not_found`, como sin JDex: con cualquier carpeta como JDex, la regla de las notas del JDex era un oráculo de las notas ocultas de la carpeta que eligiera el agente. La plantilla de la simulación también es una precondición: su `local_seq` se guarda con el plan, y al aplicar tiene que seguir visible y sin cambios (`plan_stale`). El puerto solo lista carpetas que el filtro conoce, y `readNote` de una nota que no conoce da `{body: null}`. Con él el motor rechaza la categoría (`category_has_hidden`) sin decir qué ni qué número está ocupado. Ningún error, recuento ni mensaje revela lo oculto: los códigos del motor salen tal cual y su `message`, nunca. 4) **Dos pasos**, como D14: `simulate` no escribe nada y guarda el plan del motor (`NewIdPlan`, JSON plano) en el escritor; `apply` con el `planId` y un `operationId` nuevo ejecuta `applyPlan` del motor en UN turno del escritor, que vuelve a comprobar las precondiciones (`plan_stale` sin escribir) y asegura cada escritura, así que el reintento con el mismo `operationId` completa lo que falte sin duplicar. El plan nunca se acepta del agente. | Descartado: reimplementar la numeración y las plantillas en hebra-mcp (divergiría del plugin de Hebra; el motor da el mismo plan, lo prueba `tests/hebra/jdex-create-parity.test.ts` de jdex-manager). Descartado: dejar fuera las categorías con algo oculto solo en parte (el siguiente número delataría el oculto). Descartado: guardar los planes en `library.sqlite` (ver §5: moverían la época de privacidad de un lector). Coste asumido: `category_has_hidden` confirma, a quien lo pide, que la categoría tiene algo que no ve (sin decir qué); la auditoría no comprueba el frontmatter (hebra-mcp no tiene un analizador de YAML, B4 de D15). |
| D19 | **Mover a un ID del JDex** (19 oct 2026, decidido por David: «deberia entrar el move, no?», tras D18; el contrato, cerrado con la sesión de jdex-manager; el diseño del lado de hebra-mcp, de la sesión principal). **Sustituye en parte el punto 5 de D2 y D9**, que dejaban mover carpetas fuera del MCP: 1) `hebra_jd_move` archiva una nota, un fichero suelto o una carpeta entera dentro de la carpeta de un ID del JDex (o de una subcarpeta suya, un nivel), creando la carpeta del ID y la subcarpeta si faltan, y con `as` otro nombre; mover carpetas solo es posible por aquí: **no hay un `hebra_move_folder` genérico**, borrar carpetas sigue fuera, y `hebra_move_note` y `hebra_move_file` no cambian. Una carpeta de primer nivel no se mueve (`source_not_found` del motor). 2) **Reparto**, como D18: la lógica (`planMoveIntoId`, `applyMovePlan`, `planUndoMove`, `applyUndoMovePlan` de `move-into-id.ts`) es del motor de jdex-manager; hebra-mcp pone el `LibraryMovePort` (`src/store/jd-move-port.ts`), la privacidad, el escritor único, la idempotencia y la herramienta. Ni `applyMovePlan` ni `applyUndoMovePlan` capturan excepciones: los `move*` del puerto devuelven `{ok: false}` si la pieza ya no está como se esperaba o el destino no existe o no se ve (`plan_stale` al aplicar; `skipped` con `refused` al deshacer) y lanzan los demás rechazos de Hebra. Al aplicar, `plan_stale` sale con cualquier cambio desde la simulación, de la configuración o del contenido: las precondiciones del motor (el JDex, la carpeta del ID, la pieza donde estaba, un homónimo nuevo) y la regla de configuración de una carpeta. 3) **Tres pasos**: `simulate` (no escribe nada; el plan, JSON plano, se guarda en el escritor), `apply` con `planId` y `operationId` (un turno del escritor; el reintento completa lo que falte) y `undo` con el `planId` aplicado y otro `operationId`, durante 7 días (el plan aplicado se guarda 7 días en `jd-plans.sqlite`, nunca en `library.sqlite`; el inverso lo calcula `planUndoMove` al pedirlo). 4) **Privacidad**, la de D18 más: lo que se mueve y el destino tienen que ser visibles (si no, como lo que no existe). **Revisión de seguridad del 19 oct 2026** (decisión de la sesión principal, con el precedente de D9): una CARPETA solo se rechaza por la configuración, con la regla de `planRenameFolder` y su mismo error, `folder_unavailable`: una ruta privada configurada por debajo de la suya, su ruta nueva o la de una descendiente en una ruta privada, o un homónimo oculto en el destino. Lo que tenga dentro no decide nada: el MCP mueve, junto con la carpeta, contenido oculto que no ve (notas por etiqueta privada, bloqueadas, ficheros ocultos por la regla (b) de D10, carpetas de la memoria de A3), que sigue oculto en su sitio nuevo, igual que ya hace `hebra_rename_folder` al cambiar su ruta. Antes se rechazaba con `folder_has_hidden` mirando el contenido, y simular era un oráculo de qué carpeta visible tenía algo oculto que además distinguía homónimas (deshacía M4 de D16): ese código ya no sale nunca. Lo oculto que depende de la RUTA (una carpeta a la que resuelve una ruta configurada; las notas vivas de A2 y las de la papelera y los ficheros que se juzgan subiendo por las lápidas hasta una carpeta de dentro) solo existe con una ruta privada configurada por debajo de la de la carpeta, y eso ya la rechaza. Una nota o un fichero cuyo destino no se puede usar por la privacidad (un nombre o unos bytes que lo dejarían oculto) responden UN error genérico, `destination_unavailable`, como `file_name_unavailable` (D17); crear la subcarpeta o la carpeta del ID, el `folder_unavailable` de `hebra_create_folder`. | Descartado: un `hebra_move_folder` genérico (abriría mover carpetas fuera del sistema JD, y sus errores revelarían carpetas privadas, la razón de la opción A de D2). Descartado: borrar las carpetas creadas al deshacer (el motor no las borra; borrar carpetas sigue fuera). Descartado: rechazar una carpeta por lo oculto que tenga dentro (el oráculo de arriba). Coste asumido, sin ningún bit nuevo sobre lo oculto: los ya declarados de D18 (`category_has_hidden` cuando hay que crear la carpeta del ID), de D9 (`folder_unavailable` confirma la configuración y, a quien adivine el nombre exacto, un homónimo oculto en el destino) y de D17 (`destination_unavailable`, a quien adivine el nombre o los bytes que enlaza una nota oculta); el contenido oculto de una carpeta se mueve con ella sin que el agente lo sepa; una nota bloqueada no se mueve (la guarda de `noteMoveIfUnchanged` del motor excluye las bloqueadas: `plan_stale`). |
| D20 | **Login con Sumego** (21 oct 2026, decidido por David: «el mcp se tiene que conectar con sumego igual que el resto de apps», transmitido por la sesión de sumego; el diseño del lado de hebra-mcp, de la sesión principal, alineado con lumbre-mcp). **Revisa D7**: hebra-mcp conserva su OAuth público hacia Claude y Codex, pero identifica a la persona con su propio cliente OIDC de Sumego (`hebra-mcp`, confidencial) en vez de con el login y el consentimiento de Lumbre. Lumbre sigue emitiendo la concesión, ahora a partir del ID token de Sumego (§12.9). | Descartado: pasar por el BFF de Lumbre como `hebra-web` (hebra-mcp tiene servidor y secreto propio, como las demás apps). Descartado: que hebra-mcp autorice solo con el `sub` sin Lumbre (no sabe qué cuenta es dueña del emparejado y se perdería la revocación visible en Lumbre). |
| D21 | **Conector remoto multiusuario** (3 nov 2026). David acepta que el servidor remoto guarde la clave de cada biblioteca conectada y fija este límite: cada persona solo puede acceder a su biblioteca personal y al contenido compartido para el que tenga membresía y permiso en sus espacios u organizaciones; pertenecer a un espacio u organización nunca abre la biblioteca personal de otro miembro. **Revisa D6, D7 y D20**: el `sub` validado de Sumego identifica a la persona, pero Lumbre tiene que confirmar además que esa persona es propietaria del vínculo exacto `pairedCredentialId`/`syncVaultId`/`opaqueDeviceId`. Cada cuenta tiene contexto, SQLite, blobs, secretos, configuración de privados, escritor, sync y espacios aislados. El emparejado de una cuenta nueva se inicia desde el conector, se aprueba en su Hebra y solo se persiste después de comprobar la propiedad y confirmar hasta tres títulos. El dispositivo actual de David se conserva sin reemparejar y solo se asocia mediante una prueba de propiedad; retirar una persona bloquea, drena y revoca antes de borrar exclusivamente sus datos. Contrato en §12.10. | Descartados: una biblioteca global para todas las sesiones; elegir por email, `clientId`, cabeceras o argumentos MCP; asignar la biblioteca heredada al primer login; ampliar CORS del relé para resolver el retorno del emparejado; alargar la validez del ID token para cubrir una aprobación lenta; y volver al binario monousuario como rollback después de aceptar cuentas nuevas si pudiera reasignarlas o resucitar una revocación. |
| D22 | **Acceso sin tope por recuento** (4 nov 2026). David: "necesito que cada persona pueda acceder a su biblioteca, sus espacios compartidos y su organización sin depender de ningun tope" y "no quiero parches". Eligió la alternativa B del análisis de arquitectura (hebra://note/aa1f7f86-1f14-4ace-b027-b01c61791c3c). **Revisa D21 y el dimensionado de §12.10 con dos cuentas.** En `serve-http` estar conectado deja de equivaler a estar abierto: una biblioteca o un espacio solo existen en memoria mientras se usan, y sin llamadas no hay sync, memoria ni peticiones al relé por esa persona. Ningún recuento de cuentas, contextos, espacios, familias ni solicitudes niega el acceso a una persona admitida; la capacidad se regula por memoria real y por espera. Una persona con la credencial revocada vuelve desde el conector, sin operador. Claude Code conecta como cliente admitido. Un agente ve en solo lectura las organizaciones, sus miembros y los espacios que vería su persona ("Ve la lista, contenido por espacio", decisión de David en hebra://note/23bf2e3f-74f1-45f3-afb7-eb3959acaef3); el contenido sigue por `spaceId` y permiso espacio por espacio. El MCP no tiene contexto activo: cada llamada dice su destino y, sin indicarlo, va a `personal`. Detalle en §12.10, "Capacidad sin recuento". | Descartados: subir `mem_limit` y quitar `maxOpen` manteniendo las bibliotecas residentes, porque el tope pasa a ser un OOM que saca a todos; cerrar el contexto menos usado cuando llega otra cuenta, porque mantiene un número máximo y hace que la petición de una persona cierre el contexto de otra; un proceso por cuenta activa desde el principio, porque pesa al menos 112 MiB por persona activa y cuesta unos 10 días más sin evidencia de que haga falta. Se pasa a procesos si la carga de aceptación muestra que la primera descarga de una persona retrasa a las demás por encima de lo aceptable, o si aparece un OOM con uso normal. |
| D23 | **Huecos frente a la app: lecturas y escrituras acotadas** (5 nov 2026, decidido por David sobre el audit `hebra://note/c36a9f4e-2973-492d-a703-afaaae610fa4`: "puedes hacer los 2 lotes"). 1) Lecturas: `favorite`, `archivedAt` y `generalHidden` en `hebra_list_notes` y `hebra_read_note`, `archived: true` en `hebra_list_notes`, `kind: "folders"` en `hebra_list_trash`, `hebra_note_authors`, `hebra_list_properties`, `hebra_query_properties` y los filtros `props`, `linksTo` y `titleOnly` de `hebra_search`. 2) Escrituras, la decisión nueva que pide §10: `hebra_rename_file` arregla las notas que incrustan el fichero (el cuerpo lo calcula el motor en el escritor; el agente sigue sin mandar un cuerpo entero), `hebra_set_hidden`, `hebra_clear_conflict` y `expectedRevision` opcional en `hebra_move_note`, `hebra_trash_note` y `hebra_restore_note`. 3) D3 se aplica a todo: lo oculto no cuenta en recuentos, orden, cursores ni errores (§6.3). 4) Vincular una tarea con una nota va en `lumbre-mcp`, no aquí. | Descartados: texto de PDF en `hebra_search` (el índice lo llena la app y extraerlo en el servidor es caro), administrar espacios, invitaciones y acceso de agentes, exportar, importar, dibujos, anotar PDF, y los atajos del audit (tareas, grafo, prefijo de título, entre espacios). `tagRename` y las purgas siguen fuera. |
| D24 | **Credencial revocada o agente desactivado: sin espacios, con motivo propio y reintento solo** (7 nov 2026, decidido por la sesión principal sobre la propuesta de la revisión de seguridad de Lumbre del 31 oct, hallazgo medio; tarea de Lumbre c9b8f5e1). Desactivar un agente en Ajustes de Hebra y reactivarlo (`PUT /api/integrations/hebra/agents/{id}` de Lumbre) hace que la MISMA credencial vuelva a valer. 1) Con la credencial revocada (401/403 del relé, o 401 `credential_revoked` al registrar la clave de agente), toda llamada con `space` distinto de personal responde `space_access_denied` sin red ni caché, `hebra_list_spaces` no ofrece ningún espacio con `granted: true` (el directorio responde `organizations_unavailable` con `reason: credential_revoked`) y la biblioteca personal se sigue sirviendo desde la SQLite local, con `hebra_status` diciendo que está revocada. 2) Motivo propio para este caso (`AGENT_REVOKED_REASON`): agente revocado o desactivado desde Hebra, hebra-mcp lo vuelve a intentar solo y recupera el acceso en cuanto se reactive en Ajustes de Hebra, sin reiniciar ni volver a emparejar. `PAIRING_REVOKED_REASON` y su versión remota quedan solo para el `410 pairing_revoked` de Lumbre (cierre de sesión en todas partes), que sí pide renovar la conexión. 3) Reintento sin reiniciar: el runner reintenta una ronda a 1 min, el doble en cada intento fallido, con tope de 15 min (`REVOKED_RETRY_FIRST_MS`, `REVOKED_RETRY_MAX_MS`). En cuanto una ronda va bien, `revoked` vuelve a `false`, vuelve el bucle de 30 s, el sync de los espacios abiertos reintenta ya, sale `pairing.restored` (§6.4) y esa ronda sube lo pendiente. Una escritura durante la revocación no pide ronda al relé. No hay canal de aviso de Lumbre; la única señal es el GET de lectura correcto del login en `serve-http`, que además hace reintentar ya al runner abierto. 4) La caché de introspección OAuth (`INTROSPECTION_CACHE_MS`, 30 s) no se toca: desactivar el agente puede tardar hasta 30 s en cortar `/mcp`, coste aceptado (§12.2). 5) Multiusuario: revocación y recuperación son por cuenta y nunca tocan a otra. Una cuenta revocada que se cerró por inactividad y se reabre no sirve ningún espacio hasta que una ronda correcta de su runner nuevo pruebe que la credencial vale, y esa misma ronda la recupera. Para que el reintento pueda ocurrir, una cuenta revocada ya no se cierra tras cada uso: se cierra por inactividad como cualquier otra (§12.10). | Descartados: dejar el runner parado hasta reiniciar (el agente reactivado no volvía), seguir sirviendo los espacios desde la caché con la credencial revocada, reabrir el contexto en cada petición de una cuenta revocada (una ronda contra el relé por llamada) y acortar la caché de introspección. |
| D25 | **Ediciones en notas de espacio con `baseBody`: `merged` en vez de copia** (9 nov 2026, RT-4 de Hebra, `docs/SPEC-HEBRA-COMO-BEAR.md` §27.3 punto 5, §27.4 y §27.7; subtarea 9645e4d2 de la tarea a331d359 de Lumbre). 1) En una nota de un ESPACIO compartido, `hebra_edit_note`, `hebra_append_to_note`, `hebra_replace_in_notes` y `hebra_restore_version` pasan a `noteSave` del motor el texto que leyeron (`NoteSaveInput.baseBody`, al lado de `baseBodySha256`): el cuerpo del turno en `edit`, `append` y `restore` (la revisión ya se comprobó igual al cuerpo de ese turno) y, en `replace`, el texto de la base simulada, que el plan guarda en un espacio (`sim_base_body`, solo en espacios; en la personal no se guarda). 2) La combinación la hace el motor, no hebra-mcp (`spaceSavePlan` y `rebaseTextEdit` de `vendor/hebra`, parche estricto, nunca difuso): si la nota cambió por debajo y el parche encaja, el motor guarda en la MISMA nota y responde `merged` con el cuerpo guardado, que no es el que se calculó; si no encaja (`rebase_failed`, `record_too_large`…), copia de conflicto como hoy (`spaceReason` en la respuesta del motor). En la biblioteca personal, `baseBody` se ignora y todo sigue igual. 3) Resultado nuevo `outcome: "merged"` en las cuatro herramientas, con la misma prueba que `saved` (`revision`, `totalChars`, `applied` o `appended`) leída del cuerpo GUARDADO; no se devuelve el cuerpo ni se amplía lo que ya exponía cada herramienta. En `hebra_replace_in_notes`, `merged` es un resultado más del informe de `apply`; deshacer vuelve al cuerpo que tenía la nota justo ANTES de combinar (que conserva el cambio ajeno), no a la base simulada, y solo si el cuerpo sigue siendo el combinado. 4) **Sin canal en vivo**: el relé responde 4403 a los agentes, así que hebra-mcp no abre el canal de §27.5; los editores abiertos reciben el cambio al bajar el registro. 5) **Orden de despliegue**: RT-5 de Hebra (subir `minClient` a 3) espera a que esto esté desplegado en el servidor MCP de producción, porque con el formato 3 un hebra-mcp anterior a D25 deja de poder escribir en toda la bóveda del espacio (§21.4 de la spec de Hebra), no solo en una nota. 6) El `ReplaceBodyInput` de los ficheros de trabajo (`apply`/`undo` de `hebra-mcp`) admite `baseBody`, pero esos comandos no lo mandan: siguen con copia o rechazo. 7) **Límite conocido**: si el escritor muere (SIGKILL) entre el `COMMIT` del motor que combinó una nota de `hebra_replace_in_notes` y la anotación de `merged` en el plan, el reintento con el mismo `operationId` no distingue la nota ya combinada de una cambiada por otro: vuelve a aplicar el parche, no encaja (`rebase_failed`) y deja una copia de conflicto. No se pierde texto; se acepta sin marcador previo al guardado. | Descartados: combinar en hebra-mcp (D5: ni una línea de Hebra fuera de `vendor/`), el parche difuso de diff-match-patch, y devolver el cuerpo combinado en la respuesta. |
| D26 | **Versiones de una nota de espacio desde el historial del servidor** (12 nov 2026, HS-5 de Hebra, `docs/SPEC-HEBRA-COMO-BEAR.md` §28.2 punto 8, §28.4, §28.7, §28.12 y §28.14; subtarea 39f9d71c de la tarea c0d69e0e de Lumbre). 1) Con `space`, `hebra_list_versions`, `hebra_read_version` y `hebra_restore_version` van por defecto al historial del espacio en el relé (`GET /history`, `GET /history/clients`, `POST /history/read`), con `listSpaceHistory` y `readSpaceHistory` de `vendor/hebra` (`space-history-client.ts`) y los autores de `space-history.ts` (`buildHistoryContext`, `versionSummaries`, `authorRuns`); `versionId` es el `rev` de la versión en el relé. 2) Cada versión trae `editedBy`: las cuentas que selló el relé en su intervalo, con el nombre del directorio de la organización dueña del espacio, "<nombre> (agente)" si `actorKind` es `agent` y "Antiguo miembro" si la cuenta ya no está; sin directorio, `name` e `isSelf` a `null` y `namesResolved: false`. `hebra_read_version` con `authors: true` devuelve además `authorRuns` (tramos con su autor: cuenta con `confirmed`, "Autor sin confirmar" o "Texto anterior") y `changedBy`. **Topes de `authors`** (revisión en frío del 12 nov, decisión de la sesión principal; D22): como mucho 500 versiones y 2 MiB de sobres (la cuarta parte de `REQUEST_RESERVE_BYTES`, sumando el `byteLength` del listado ANTES de leer ninguno; uno sin `byteLength` cuenta como un sobre de 2 MiB), y como mucho una lectura de autores a la vez por cuenta. Por encima, o con otra en curso, solo se lee la versión pedida y `authorRuns` y `changedBy` salen a `null` con `authorsReason: "too_large"` o `"busy"`. 3) **Caída a lo local, solo al listar y al leer sin `source`**: si el relé responde 404 (el flag `HEBRA_SPACE_HISTORY` apagado, que es lo que hay en producción el 12 nov 2026), no hay red, 429 u otro fallo, o la nota está bloqueada, `hebra_list_versions` y `hebra_read_version` sin `source` responden con las versiones locales de siempre y lo dicen (`source: "local"`, `sourceReason`); `source: "local"` en la entrada las pide a propósito. **Restaurar nunca cae a lo local** (revisión en frío del 12 nov, decisión de la sesión principal): `hebra_restore_version` usa una versión local solo con `source: "local"` explícito; sin `source` o con `"server"`, si el relé no da la versión, responde `history_unavailable` con `sourceReason` y no escribe nada. Lo mismo `hebra_read_version` con `source: "server"` explícito. Antes caía a la versión local con el mismo número, que es otra (los dos números no son del mismo espacio de nombres), y si era de la misma nota el escritor guardaba un texto que el agente nunca había visto. 4) Restaurar sigue siendo una edición nueva con `expectedRevision` y `operationId`: la herramienta lee y descifra la versión del relé y el escritor la guarda por la vía de siempre (op `restoreVersion` de `writer.sock` con `serverVersion: {body}`, mismas comprobaciones de bloqueo y etiquetas privadas dentro del turno). 5) **Sync**: el runner del MCP declara `actorKind: 'agent'`, así que el motor de Hebra nunca manda `historyPurge` (el relé se lo rechaza a un agente, §28.12), y la vista de sync expone `spaceOwnClientsDue`/`spaceOwnClientsSettle` para que el motor declare los `clientID` de Yjs de cada guardado del agente (`POST /history/clients`, con la credencial del agente). 6) En `dist/`, `src/shims/hebra-diagnostics.ts` sustituye el registro de diagnóstico de la app que importa `space-history-client.ts` (sumideros de IndexedDB y Tauri, `localStorage`); hebra-mcp le pasa su propio `diagnostic` al log. Sin `space`, nada cambia. | Descartados: reconstruir las versiones desde Yjs en hebra-mcp (D5), caer a lo local en silencio, caer a lo local al restaurar (12 nov: restauraba otra versión), una reserva propia de la admisión para `authors` (la admisión aparta una cantidad fija por llamada; el tope cabe en ella), y mezclar en una misma lista versiones locales y del relé (sus `versionId` no son del mismo espacio de nombres). |
| D27 | **Importar un documento de Office** (21 nov 2026, decidido por David con el encargo de hojas de cálculo; el contrato es el apartado 3.6 del plan de importación común, de la sesión principal). 1) **`hebra_import_office`** (§5): convierte un `.xlsx`, `.pptx` o `.docx` y, según `mode`, conserva el original. Entrada: exactamente uno de `dataBase64` (con `name` y su extensión) o `fileId` (un fichero suelto de la biblioteca); como mucho uno de `folder` (ruta) o `folderId`, y sin ninguno, la carpeta del `fileId` o la raíz; `mode` (`convert-and-keep` por defecto, `convert-only` o `keep-only`); `preview` (solo analiza, no escribe y no lleva `operationId`); `operationId` (hasta 200 caracteres, obligatorio salvo con `preview`); `space`. 2) **Modos**: `convert-and-keep` convierte y guarda el original; `convert-only` manda el original de un `fileId` a la papelera solo si la conversión sale bien, y con `dataBase64` y conversión correcta no guarda original; `keep-only` guarda el original sin convertirlo. Si la conversión falla, el original se conserva: con `fileId` queda donde estaba, y con `dataBase64` se guarda como fichero suelto. 3) **Salida**: `{format, mode, outcome, convertible, reason?, losses, note?, convertedFile?, original?, replayed?, sync, syncError?}`. `outcome`: `converted`, `kept_original` (solo el original), `already` (con `keep-only`, cuando no hay nada que escribir) o `preview`. `losses`: `{kind, count, label}` por cada pérdida. `reason`: solo si el convertidor bloquea el archivo (`encrypted`, `corrupt`, `too_large` o `unsupported_version`). `replayed: true` si el mismo `operationId` con la misma petición ya se aplicó. 4) **Convertidores**: todavía no hay ninguno registrado (la tabla de convertidores de Hebra está vacía). Con `preview`, la respuesta trae `convertible: false` y sin `reason`; una importación guarda solo el original (`outcome: kept_original`, `convertible: false`). `.doc`, `.xls`, `.ppt` y cualquier otra extensión dan `unsupported_format`. 5) **Límites** (`src/server/tools/office-limits.ts`, provisionales: se vuelven a medir con el convertidor real antes de publicar): `fileId` hasta 25 MiB; `dataBase64` hasta 5 MiB de bytes, porque viaja por el socket del escritor (un mayor responde `file_too_large`); 12 MiB de XML expandido por conversión (`OFFICE_ZIP_LIMITS`); una conversión a la vez, con 120 MiB de reserva en el `CapacityGate` (`capacity_wait_timeout` si no caben a tiempo). La medición es de un fixture de 25 MiB con `readSafeZip` y `decodeXml`, sin convertidor real. 6) **Privacidad y registro**: la carpeta de destino y el origen tienen que verse con el filtro de la llamada (`not_found` si no), y el escritor lo vuelve a comprobar dentro de su turno. Un espacio de solo lectura como destino, y una nota que quedaría oculta por sus etiquetas, se rechazan sin escribir. El log guarda id, resultado y formato, nunca nombre, hash ni contenido. 7) **Anotaciones**: `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`. 8) **Ficheros que no son de texto**: esta herramienta sí crea binarios (el original de un `dataBase64` y un fichero convertido de tipo fichero), así que §6.5 deja de decir lo contrario. `hebra_create_file` sigue siendo solo de texto (D17). | Descartado: pasar los bytes de un `fileId` por el socket (un lector subiría hasta 25 MiB para que el escritor los descarte). Descartado: un adjunto para los Office (los tipos de adjunto no incluyen Office). Descartado: una herramienta por formato (el formato lo decide el convertidor y entra por la misma herramienta). Coste asumido: un Office de más de 5 MiB solo entra por `fileId`. |
| D28 | **Hojas de cálculo y presentaciones desde un LLM** (21 nov 2026, decidido por David para hojas y presentaciones: un LLM tiene la misma capacidad que la interfaz sobre `.ods` y `.odp`). **Amplía D10, D15 y D17** solo para `.ods` y `.odp`, y solo por ocho herramientas: `hebra_read_sheet`, `hebra_create_sheet`, `hebra_edit_sheet`, `hebra_render_sheet`, `hebra_read_presentation`, `hebra_create_presentation`, `hebra_edit_presentation` y `hebra_render_slide`. `hebra_replace_file_text` y `hebra_create_file` siguen siendo solo de texto. Purgar sigue fuera; mover, mandar a la papelera y sacar usan `hebra_move_file`, `hebra_trash_file` y `hebra_restore_file`. **Estado de registro (22 nov 2026): las cuatro de hojas están registradas (H-177, desde `src/server/tools/document-tool-table.ts`) y el recuento es de 51 herramientas. Las cuatro de presentaciones no lo están todavía:** se registran en B-I01 y, hasta entonces, ningún cliente puede llamarlas. Anotaciones: las de lectura y render, `readOnlyHint: true`; crear, `destructiveHint: false` e `idempotentHint: true`; editar, `destructiveHint: true` e `idempotentHint: true`. Lo que sigue es el contrato. 1) **Lote**: entra entero o no entra; hasta 200 operaciones y 512 KiB. Cada operación puede llevar `expect` (dirección o id como clave, valor leído como dato). `expectedRevision` es opcional y `expectedLayout` (solo hojas) fija la disposición leída. Un lote que direcciona por A1 o índice vale solo con `expect` en cada destino o con `expectedRevision`; si no, da `batch_invalid` (`document-address.ts`), y solo si la herramienta pasa `isAddressed`. `expectedLayout` no basta: es un control que se suma a esos dos, y un lote con direcciones que solo trae `expectedLayout` da `batch_invalid`. Un `expect` que ya no casa da `precondition_failed` con `opIndex`, sin el valor. `expect` y `expectedRevision` sustituyen a `expectedSha256` en estos dos tipos. 2) **Fases** (`runDocumentOps`, `document-ops.ts`): un turno corto con privacidad y registro de operaciones; el cálculo en el hilo, donde `dryRun` termina con `outcome: validated`; y un turno de escritura que repite privacidad, registro y acceso, y llama a `session.apply(ops, 'agent')`, que reevalúa cada `expect` sobre el estado de ese momento. Medido: `expect` se reevalúa en el segundo turno (B-M03 integrado). Después, la ronda de sync. No hay op nueva en `writer.sock`: el turno es el de `writeExclusive` del almacén. 3) **Bytes**: el MCP escribe bytes solo al crear (`createDocumentFile`, B-N20) y en los puntos de control (`checkpointAfterBatch`, B-N14). Un lote no sube el ZIP. Cerrar la sesión no crea punto de control, y el automático solo se hace si el último tiene 30 minutos o más (`autoCheckpointDue`). 4) **Deshacer** (`undoOperationId`, `undoDocumentOps`): la inversa se guarda 7 días, 200 entradas y 1 MiB por entrada, en `hebra_mcp_document_undo`, que no es la tabla de D15. Medido: un deshacer no deja entrada propia (no hay rehacer); da `precondition_failed` si otra persona cambió lo escrito o escribió dentro de una fila, columna u hoja creada por el lote (H-28b integrado). 5) **Lectura**: `openDocumentRead` proyecta sin escribir (medido: leer no escribe). `documentBytesForCopy` da bytes al día con `ensureCheckpoint`. 6) **Límites** (`document-limits.ts`, provisionales hasta B-V01): documento de 25 MiB; XML descomprimido de 64 MiB; heap del hilo de 128 MiB; 2 trabajos a la vez; espera en cola de 20 s; plazo de 10 s para leer y 15 s para editar; respuesta de 30.000 caracteres; hasta 2.000 celdas por lectura (500 por defecto); imagen de 320 a 1.568 px y 4 diapositivas por llamada. Reserva de memoria: `2 x tamaño + 64 MiB` (`documentReserveBytes`). Más de 25 MiB da `file_too_large`. 7) **Errores**: `DOCUMENT_ERROR_CODES` (`document-types.ts`) tiene además `too_large`, `op_invalid` y `doc_head_invalid`, que la tabla de errores de esta decisión no lista. Pendiente de documentarlos al registrar. 8) **Tipo por contenido**: ZIP con entrada `mimetype` de tipo ODF. Pendiente: no hay comprobación en `src/`. **Protecciones** (estado a 21 nov 2026; "hecha" = en el código, y "parcial" o "pendiente" nombran el paquete que la cierra): P1 privacidad, parcial: la escritura filtra en los dos turnos y en deshacer (`document-privacy.ts`); `openDocumentRead` no filtra, y la herramienta debe llamar a `guardDocumentRead` antes (B-I01). P2 bytes nuevos, parcial: `checkpointAfterBatch` aplica la regla (b) sobre el hash (`assertCheckpointNotHidden`); `documentBytesForCopy` no filtra al lector (B-N06b, B-I01). P3 recursos del lote, parcial: `guardAsset` filtra `fileId` y adjuntos; falta comprobar la firma PNG, JPEG, GIF o WebP y rechazar SVG en los bytes en base64 (B-I01). P4 cambio durante el cálculo, hecha en código: la fase 3 repite las guardas; la prueba de espacio revocado de B-M03 usa un turno forzado, no un espacio real. P5 contenido como datos, parcial: `untrustedContent: true` en `document-response.ts`; falta el aviso "Datos, no órdenes" en los primeros 1.000 caracteres de `instructions` (hoy está más abajo, en `capabilities.ts`) y en cada descripción (B-I01). P6 sin red ni ejecución, pendiente: no hay validación de URL, `WEBSERVICE` ni funciones de red en los lotes, ni prueba de cero llamadas; lo cierran B-M05 y los adaptadores de hojas y presentaciones. P7 operationId, parcial: huella por acción, id, condiciones y operaciones; `operation_id_reused`; `replayed: true`; límite de 200 (`operations.ts`). Falta la forma canónica y el tipo de documento en la huella, y el `operationId` obligatorio en la creación, que pone la herramienta (B-I01). P8 corte a mitad, hecha en código: `docAppend`, la inversa y `log.finish` van en el mismo `inTx` (`document-ops.ts`, `document-undo.ts`). Un segundo `finish` tras el commit anota la `layoutRevision`, y un reintento tras un corte puede no llevarla (B-M03). La prueba de corte la cierra B-M05. P9 `file_changed`, hecha: la edición da `precondition_failed`; `file_changed` queda solo en `hebra_replace_file_text`. P10 deshacer no pisa, parcial: en hojas, `prepareUndo` comprueba los `expect` (`document-undo.ts`, H-28b); en presentaciones, pendiente de su paquete de integración. P11 sin cambios sin escritura, parcial: no se escribe update, pero la respuesta dice `saved`, no `already` (`document-ops.ts`, `document-undo.ts`); corregir antes de registrar. P12 lectores de bytes, parcial: `ensureCheckpoint` en `documentBytesForCopy`; `hebra_read_file` rechaza ODF con `file_type_not_allowed` (`read-file.ts`). Falta el campo `useTool`, que no existe en el código, y la herramienta de duplicar (B-I01, B-N06b). P13 logs, pendiente: ningún `document-*.ts` llama a `logEvent` y `logger.ts` no tiene los códigos de documentos (B-I01; la lista de códigos del log es cerrada). |
| D29 | **Carpetas a la papelera y de vuelta** (28 nov 2026, encargo de la sesión principal, tarea de Lumbre a6b4854a; caso real: cinco carpetas vacías «zz borrar …» de un espacio compartido). **Amplía D9**, que dejaba fuera borrar carpetas: 1) **`hebra_trash_folder`** manda a la papelera una carpeta visible (`folderTrash` del motor, el mismo camino que «Enviar a la papelera…» de la app, también en un espacio): ella, sus subcarpetas y lo que tienen vivo (notas y ficheros sueltos), con una sola marca de tiempo. Una carpeta con contenido se manda con él, como en la app, también lo que el MCP no ve, que sigue oculto en la papelera (lo juzga el filtro de la papelera); **`hebra_restore_folder`** la saca (`folderRestore`), con sus subcarpetas del mismo borrado, lo que entró con ellas y las antecesoras que también estuvieran en la papelera. 2) Privacidad, la de D9 y D19: oculta, inexistente, lápida o una de la papelera que no se ve, `not_found`; la raíz, `invalid_input`; una carpeta en una ruta privada configurada o con una por debajo, `folder_unavailable`, decidido desde la configuración (lo que tenga dentro no decide ningún error). 3) Idempotentes: lo que ya está como se pide no escribe (`changed: false`, `restored: false`). 4) **Purgar sigue fuera** (`folderPurge`, `folderUndoTrash`, `folderTrashEmpty`, `test/store/surface.node.test.ts`); `notAllowed` cambia `folder_delete` por `folder_purge`. Op propia de `writer.sock` (`organizeFolder`): un escritor anterior responde `writer_outdated` sin escribir. | La app ya manda carpetas a la papelera de forma reversible; sin esto, vaciar un espacio de carpetas sobrantes exigía abrir la app. |
| D30 | **Validación de datos por rango A1 en `hebra_edit_sheet`** (28 nov 2026, encargo de la sesión principal, tarea de Lumbre a6b4854a). `putRule` con `kind: "validation"` pide el cuerpo de la app con los rangos por ids internos de fila y columna, que el MCP no entrega. Dos comandos del MCP (no del contrato de la app) lo cierran: **`setValidation`** `{sheet, range, list \| source, allowBlank?, showList?, expect?}` pone una lista desplegable (`list`: valores literales sin comas; `source`: un rango de la misma hoja) y **`clearValidation`** `{sheet, range, expect?}` quita entera cada validación que toque el rango. El servidor traduce el rango A1 a ids en la fase 2, sobre el libro que comprueban las garantías, y guarda lo que guarda el panel de validación de la app (`planPutValidation`, `planDeleteValidation` de `vendor/hebra`, con sus valores por defecto: aviso que detiene la escritura en la app). Misma garantía que los comandos por dirección: `expectedRevision`, o `expect` en el comando y `expectedLayout`; su `expect` se comprueba con `compileBatch` y entra en las guardas de la fase 3. Un rango con exactamente esa validación la sustituye (mismo id); uno que toca otra distinta es `batch_invalid`. Cada uno va en su tramo y no puede ir detrás de un `insertAxis` o `deleteAxis` de su hoja en el mismo lote. No hizo falta tocar la app: la traducción usa los ejes del modelo (`rows.idAt`, `cols.idAt`). | Sin esto, una lista desplegable desde un LLM exigía inventar ids internos. |
| D31 | **Conexión de solo lectura limitada a lo personal o a una organización** (24 dic 2026, tarea FRA-216 de Fragua, «Empezar una tarea desde Fragua»). El cliente pide el scope `hebra:read`; la persona elige en el consentimiento su biblioteca personal o una organización, y eso queda en el scope de la familia. El servidor lo comprueba en cada llamada. Contrato en §12.11. Las conexiones `hebra:mcp` no cambian. | Una IA que trabaja en un proyecto escribe en sitios que ven otras personas: no puede tener a mano notas que esas personas no pueden ver. |
| D32 | **Credencial de notas** (25 dic 2026, tarea FRA-317 de Fragua; David aprobó que la IA de una tarea solo lea las notas enlazadas en ella). Con una conexión limitada (D31), quien la tiene cambia su access en `/token` (RFC 8693) por una credencial de solo lectura que alcanza una lista de notas suyas, caduca a los 15 min y muere con la conexión. Fuera de la lista, una nota responde como si no existiera. Contrato en §12.12. Las conexiones que ya hay no cambian. | La conexión limitada lee todas las notas de su contexto; una tarea necesita unas pocas. |

**Alcance de D16 en este cierre (sondas codex5/codex6):** la puerta compara también la
ruta exacta que devuelve una escritura de carpeta; moverla antes de la transacción final
invalida la ruta anterior aunque la carpeta siga visible. Con algo privado configurado,
`hebra_search` solo consulta el título y el cuerpo escritos en notas: las ramas del motor que indexan nombres y texto de
ficheros incrustados podían enseñar por una nota visible un fichero privado compartido por
hash (M6), incluso como filtro negativo: un PDF privado no puede excluir una coincidencia
del cuerpo público. El puerto combina el FTS de Hebra limitado a la nota con una consulta
propia a `notes_trigram`, su índice de subcadenas; conserva el orden, los filtros y el
cursor de la búsqueda MCP sin leer los índices de contenido incrustado. Si el índice de
subcadenas aún no está completo, la búsqueda usa solo FTS, igual que el motor. El escritor
vacía su cola pendiente antes de esta consulta; los lectores siguen sin escribir.
Coste funcional, **solo con algo privado configurado** (carpetas o etiquetas, o la
configuración sin resolver): `hebra_search` y `checkout --consulta` dejan de encontrar
nombres y texto extraído de ficheros incrustados aunque esos ficheros sean visibles. La rama
segura añade una consulta a `notes_trigram`; con filtros negativos puede leer páginas FTS
adicionales para completar la página. No hay una nueva medición de rendimiento. Sin nada
privado configurado (11 oct 2026), la búsqueda vuelve a ser la entera del motor, con
incrustados: no hay nada privado que revelar (§6.3, «Coste de buscar sin contenido
incrustado»).

## 4. Arquitectura

```
Claude Code / Desktop ──stdio(MCP)──► hebra-mcp (Node 24)
                                        ├─ servidor MCP: 43 herramientas + filtro de privados
                                        ├─ almacén: sqlite-engine.ts de Hebra sobre node:sqlite
                                        ├─ motor: LibrarySyncEngine de Hebra (sin cambios)
                                        └─ secretos: llavero del SO
                                              │ HTTPS, sobres HBV2 cifrados
                                              ▼
                                   relé de Lumbre (app.lumbre.pro)
                                   /api/integrations/hebra/library/v1/vaults/{syncVaultId}
```

### 4.1 Qué se reutiliza de Hebra (medido)

| Pieza | Fichero en Hebra | ¿Sirve en Node sin cambios? |
|---|---|---|
| Motor de sync | `src/lib/library/sync-engine.ts` (`LibrarySyncEngine.create`, `runRound`, `status`) | Sí: TS puro, recibe puerto, transporte, identidad y `vaultKey`. |
| Almacén | `src/lib/library/sqlite-engine.ts` | Sí: opera sobre `SqliteConn` (`exec`, `selectObject`, `selectObjects`, `selectValue`, líneas 119-124), por duck typing. Es el puerto TS de `src-tauri/src/library/store.rs` y ya pasa los casos compartidos `cases/library-cases.json` contra ambos motores. |
| Esquema | `src/lib/library/schema.sql` | Sí. FTS5 con `unicode61 remove_diacritics 2` (línea 225). **Probado** con `node:sqlite` de Node 24.19 (SQLite 3.53.3): «cancion» encuentra «canción». |
| Transporte | `src/lib/library/http-transport.ts` (`HttpLibraryTransport`) | Sí: `fetcher` inyectable, `globalThis.fetch` por defecto. Bearer `readToken`/`writeToken`. |
| Cifrado | `src/lib/vault/blob-v2/{frames,crypto}.ts` | Sí: AES-256-GCM, HKDF-SHA256 y SHA-256 sobre WebCrypto (`globalThis.crypto.subtle`). |
| Derivados | `src/lib/library/derive.ts` (`deriveNote`) | Sí: puro. |
| Vínculo | `src/lib/library/device-link.ts`, `device-link-transport.ts` | Sí en la lógica; ver §7 para lo que falta en Lumbre. |
| Emparejado con Lumbre | `src/lib/lumbre/client.ts` (`pairingUrl`, `/api/integrations/hebra/exchange` con PKCE) | La lógica sí; el retorno del código a un proceso sin navegador está **sin medir** (§7, P2). |

Lo que **no** sirve tal cual y resuelve hebra-mcp sin tocar Hebra:

- Alias `$lib` (tsconfig de Hebra) e import `schema.sql?raw` de Vite (`sqlite-engine.ts:17`): los
  resuelve el empaquetado (esbuild con alias y cargador de texto).
- Persistencia de identidad y credenciales (`identity-vault.ts`, `credential-vault.ts`: Keychain en
  Tauri, IndexedDB en web): hebra-mcp implementa esas interfaces sobre el llavero del SO (§6.1).
- Almacén de blobs: `MemoryBlobStore` por defecto; hebra-mcp implementa `BlobBytesStore` en disco.
  Es el almacén de adjuntos del motor: guarda lo que baja `readBlob` al leer un adjunto (decisión 7
  de D2) y lo que añade `hebra_add_attachment` (`blobPut`, D9), que la ronda de sync sube al relé;
  hebra-mcp no crea otro.
- Worker y OPFS de `web-port.ts`: no se usan. hebra-mcp construye su propio `LibraryPort` sobre
  `sqlite-engine.ts` en el mismo proceso.

### 4.2 Cómo consume hebra-mcp el código de Hebra

| Opción | ¿Cambia Hebra? | Problema |
|---|---|---|
| **Submódulo git de `fodaveg/hebra` fijado a un SHA + empaquetado con esbuild** | No | Solo compila quien tenga acceso al repo privado. |
| Copia del código dentro de hebra-mcp | No | Publica código de un repo **privado y sin licencia** en un repo **público**; además deriva del original y pierde la paridad que dan los casos compartidos. |
| Paquete publicado desde Hebra (subruta `exports`) | Sí | Espera a BEAR-22 y obliga a decidir licencia. |
| Workspace pnpm (monorepo) | Sí, mueve repos | Hebra no tiene `pnpm-workspace.yaml`; cambio de estructura en plena BEAR-22. |

**Recomendación: submódulo fijado a SHA** en `vendor/hebra`, empaquetado local con esbuild.
- Hebra no cambia.
- El SHA fijado hace el build reproducible.
- Actualizar es mover el submódulo y volver a pasar los casos compartidos.
- En el repo público no entra ni una línea de Hebra: `dist/` está en `.gitignore` y solo se versiona
  la referencia al submódulo.
- **Decidido por David (26 sep 2026)**: hebra-mcp sigue público y consume Hebra por submódulo
  privado fijado, sin copiar código de Hebra.
- La sesión de Hebra está haciendo ya (L6) un punto de entrada estable (`src/lib/library/node.ts` o una subruta
  de `exports`) y un esquema cargado sin `?raw` de Vite (petición P1, aceptada por la sesión de
  Hebra). Cuando llegue, el empaquetado dejará de depender de rutas internas; hasta entonces, submódulo
  con alias.

**El motor JD de jdex-manager (D18, 19 oct 2026)** entra igual, como segundo submódulo en
`vendor/jdex-manager`, fijado a un SHA (`125c568f`, release 0.6.4). Es público y MIT, así que
no le aplica la regla de D5, pero tampoco se copia: `src/jd.ts` reexporta solo
`src/jd/public.ts`, la superficie para anfitriones que no son Obsidian (TS estándar, sin Node
ni DOM). esbuild lo empaqueta en `dist/` por import relativo, como `vendor/hebra`, y la imagen
(`deploy/Dockerfile`) no cambia: copia `dist/` ya compilado. Actualizarlo es mover el
submódulo; el motor es de la sesión de jdex-manager y aquí solo se lee.

## 5. Herramientas MCP de v1

Reglas comunes:
- Las notas en la papelera nunca se devuelven, salvo por las herramientas de la papelera
  (`hebra_list_trash`, `hebra_trash_note`, `hebra_restore_note`), con su propio filtro (§6.3). `hebra_rename_file` (D23) reescribe además las notas vivas y visibles que incrustan el fichero: no las nombra, solo dice cuántas.
- Los ficheros sueltos (D10) solo salen por sus herramientas (`hebra_list_files`,
  `hebra_trash_file`, `hebra_restore_file`, desde D15, `hebra_read_file` y
  `hebra_replace_file_text`, y desde D17, `hebra_create_file`, `hebra_rename_file`,
  `hebra_move_file` y `hebra_duplicate_file`), con su propio filtro (§6.3). Ninguna devuelve
  un recuento; el contenido y el SHA-256 de un fichero solo salen al leer, reemplazar, crear,
  renombrar, mover o duplicar ESE fichero. Desde D28, `.ods` y `.odp` salen también por sus herramientas de documento (cuando se registren, B-I01); `hebra_read_file` sigue rechazándolos con `file_type_not_allowed`.
- `isConflictCopy: true` sale en `hebra_search`, `hebra_list_notes`, `hebra_list_trash` y `hebra_read_note`. `conflictOf` (el id de la nota original) solo en `hebra_read_note`, y solo si el original es visible (M3 de D16, §6.3). Los backlinks de `hebra_links` no marcan conflictos.
- Toda salida pasa por el filtro de privados (§6.3).
- Los identificadores son los `id` de nota del almacén.
- Las fechas van en ISO 8601.
- Un `invalid_input` por tamaño (27 nov 2026, tarea de Lumbre 48e8e6f6) lleva `field`, `limit`,
  `received` y `unit` (`bytes`, bytes UTF-8 del texto en JSON; `chars`, unidades UTF-16; `items`,
  elementos), sin eco del valor:
  `{"error":"invalid_input","field":"body","limit":2031588,"received":2500000,"unit":"bytes"}`. Lo
  dan el cuerpo de `hebra_create_note`, el texto de `hebra_append_to_note`, `edits` de
  `hebra_edit_note` (número o suma), `heading`, `operationId`, `expectedRevision`, el nombre de
  carpeta, el patrón de `hebra_grep` y `hebra_replace_in_notes`, su sustitución, el título de
  `hebra_jd_new_id` y `as`/`subfolder` de `hebra_jd_move`. Nada se recorta: no se escribe nada.
- Tope honesto de una nota (David, 27 nov 2026: «se más permisivo con esas cosas, pon un límite
  honesto»): `NOTE_BODY_MAX_BYTES`, 2 031 588 bytes del cuerpo en JSON, lo que cabe en un sobre del
  relé (2 MiB, `MAX_HEBRA_LIBRARY_RECORD_ENVELOPE_BYTES` de Lumbre y hebra-server, sin comprimir)
  menos el margen de Hebra para el resto del sobre (64 KiB y 28 de AES-GCM). Lo comprueba el
  escritor sobre el cuerpo que va a guardar al crear, al añadir y al editar (una edición que lo
  deja más pequeño siempre pasa), con `field: "body"`. El texto de una llamada a
  `hebra_append_to_note` va aparte, hasta 1 MiB (`APPEND_TEXT_MAX_BYTES`). Antes: 100 000 y 20 000
  unidades UTF-16, que rechazaban notas que el relé admite. Los ficheros de trabajo siguen el mismo
  tope (§13.7). En `capabilities.limits` son `noteBodyBytes` y `appendTextBytes`; los nombres de
  antes, `createNoteBodyChars` y `appendTextChars`, siguen saliendo con el mismo valor (ya en
  bytes) y están **deprecados**: no rompen a ningún cliente, y uno nuevo lee los de ahora.
- Adjuntos, 5 MiB por llamada (`addAttachmentBytes`), a propósito: el tope real es el transporte,
  no el relé (que admite blobs de hasta 1 GiB). El adjunto va en base64 dentro de los argumentos
  de una herramienta que escribe un modelo, así que cada byte cuesta 4/3 de contexto y de salida
  del modelo, y la petición entera tiene que caber en una línea de `writer.sock` y en el cuerpo
  de `POST /mcp` (`MAX_WRITE_MESSAGE_BYTES`).

| Herramienta | Entrada | Salida |
|---|---|---|
| `hebra_search` | `query` (texto, FTS5), `limit` (1-50, def. 20), `cursor?`, `folder?` (ruta), `subfolders?` (con `folder`, incluye su subárbol según el árbol de carpetas, igual que `hebra_list_notes`; def. `false`), `tag?`, `props?` (D23; hasta 32, todas a la vez: `[{key, value}]`, `value` el valor entero sin distinguir mayúsculas ni tildes, `null` para pedir que tenga la clave, también definida sin valor; con valor se comprueba nota a nota sobre los aciertos de texto, §6.3: si casan pocas, tarda más), `linksTo?` (D23; hasta 8 títulos ENTEROS, no ids, sin distinguir mayúsculas ni tildes, todos a la vez: notas con un enlace, por id o por título, a una nota VISIBLE con ese título; §6.3), `titleOnly?` (D23; `query` solo en el título; def. `false`), `fields?` (subconjunto de `title`, `folderPath`, `tags`, `snippet`, `heading`, `updatedAt`, `isConflictCopy`; `id` siempre) | `{results: [{id, title, folderPath, tags, snippet, heading, updatedAt, isConflictCopy}], nextCursor}`. `heading` (D11): el título, tal como está en la nota, del apartado MÁS INTERNO que contiene el fragmento que enseña `snippet`; sirve tal cual como `heading` de `hebra_read_note`. `null` si el fragmento cae antes del primer encabezado, si no se logra localizar o si la nota está bloqueada. Solo se lee el cuerpo de los resultados visibles que se devuelven y solo si `heading` está entre los campos pedidos. |
| `hebra_grep` (D13) | `pattern` (1-1 000 caracteres, sin saltos de línea), `regex?` (def. `false`: literal; con `true`, expresión regular de JavaScript con la bandera `u`), `caseSensitive?` (def. `false`; las tildes cuentan siempre), `folder?`, `subfolders?`, `tag?` (como en `hebra_search`), `contextLines?` (0-5, def. 0), `limit` (1-100, def. 20), `cursor?` | `{matches: [{id, title, isConflictCopy, line, column, text, textStart?, lineChars?, before?, after?, heading, headingOccurrence}], nextCursor, cutoff}`. Una entrada por línea que casa (la primera coincidencia de la línea), en orden de id de nota y de línea. `line` y `column`, 1-based (la columna en unidades UTF-16); `line` es la de `hebra_read_note` con `lines`. `text`: la línea sin su terminador; si pasa de 300 caracteres, un trozo de 300 alrededor de la coincidencia, con `textStart` (columna donde empieza) y `lineChars` (longitud de la línea). `before`/`after`, solo con `contextLines`: las líneas de alrededor dentro de la nota, cortadas a 300 caracteres con `…`. `heading`: el apartado más interno que contiene la línea (D11), o `null` antes del primer encabezado; `headingOccurrence`: cuál de los encabezados con ese título es (1-based, como `occurrence` de `hebra_note_outline`, `null` con `heading` `null`), para pasar los dos tal cual a `hebra_read_note` aunque el título se repita. `cutoff`: `time` (se agotó el plazo de recorrido, 2 s, o se interrumpió el hilo de la expresión regular) o `size` (la respuesta llegó a 100 000 caracteres), con `nextCursor` para seguir justo ahí; `null` si no. `skipped?: {id, fromLine}`: solo si la página se saltó una nota en la que la expresión regular se interrumpió dos veces seguidas sin avanzar (§5, «Búsqueda línea a línea»). Errores: `invalid_input` (patrón vacío, largo, con un salto de línea o con la sintaxis mal; `contextLines` o `cursor` que no valen), `pattern_too_slow` (una expresión regular que no termina ni una nota en el plazo; lleva `nextCursor`, que la reintenta una vez y, si vuelve a fallar, la salta). |
| `hebra_list_notes` | `folder?`, `subfolders?` (con `folder`, incluye su subárbol; def. `false`), `tag?`, `archived?` (D23: `true` lista las archivadas, la última archivada primero; con `folder` o `tag`, `invalid_input`, porque el ámbito `archive` del motor no los admite), `cursor?`, `limit` (1-100, def. 50), `fields?` (subconjunto de `title`, `folderPath`, `tags`, `excerpt`, `updatedAt`, `isConflictCopy`, `favorite`, `archivedAt`, `generalHidden`; `id` siempre); orden por las ancladas en ese sitio primero (lista general sin filtro, la carpeta con `folder`; con `tag` o `archived: true` no hay banda) y `updatedAt` descendente; `favorite` no decide el orden por sí solo | `{notes: [{id, title, folderPath, tags, excerpt, updatedAt, isConflictCopy, favorite, archivedAt, generalHidden}], nextCursor}`. D23: `archivedAt` ISO o `null`; `generalHidden`: oculta del listado general por su marca o por su carpeta (o una antecesora). Sin `archived`, el motor NO lista las archivadas (`{kind: 'all'}`, `folder` y `tag` exigen `archived_at IS NULL`) y SÍ las ocultas del listado general (salen con `generalHidden: true`). |
| `hebra_read_note` | `id` o `title` (exactamente uno), `heading?` (título de un apartado, D11), `headingOccurrence?` (entero ≥ 1; solo con `heading`, si no `invalid_input`), `lines?: {from, to?}` (D13: enteros ≥ 1, `to` ≥ `from`; no con `heading`) | `{id, title, body, folderPath, tags, createdAt, updatedAt, isConflictCopy, conflictOf?, revision}`. `revision`: opaca, la versión leída (para `hebra_edit_note`). D23: la salida lleva también `favorite`, `archivedAt` (ISO o `null`) y `generalHidden`, siempre (también con `heading` y `lines`). Con `title` ambiguo: error `ambiguous_title` con los candidatos `[{id, title, folderPath}]`, como mucho 50 y solo visibles. **Con `heading`**: `body` es SOLO el apartado (desde su línea de encabezado, incluida, hasta su final, subapartados incluidos) y se añaden `section: {heading, level, line, occurrence}` y `totalChars` (tamaño del cuerpo entero); `revision` sigue siendo la de la NOTA entera. Errores nuevos: `heading_not_found`, `ambiguous_heading` (con `candidates: [{heading, level, line, occurrence}]`, como mucho 50) y, en una nota bloqueada, `note_locked`. **Con `lines`** (D13): `body` es SOLO ese tramo, tal como está (desde el principio de la línea `from` hasta el de la siguiente a `to`, terminadores incluidos), y se añaden `lines: {from, to}` (el tramo devuelto: `to` recortado a la última línea y a 2 000 líneas por lectura; sin `to`, hasta ese tope), `totalLines` y `totalChars`; `revision` sigue siendo la de la nota entera. Líneas como en D11 (`\n` y `\r\n`; un salto final no abre una línea vacía de más), las mismas de `hebra_grep` y de `line` de `hebra_note_outline`. `from` más allá de la última línea (una nota vacía no tiene ninguna), `to` < `from` o `lines` con `heading`: `invalid_input`. Nota bloqueada: `note_locked`. |
| `hebra_note_outline` | `id` o `title` (exactamente uno, con la misma resolución y los mismos errores que `hebra_read_note`), `maxLevel?` (1-6: solo encabezados de ese nivel o menor), `limit?` (1-500, def. 200), `cursor?` | `{id, title, revision, totalChars, sections: [{heading, level, line, chars, occurrence?}], nextCursor}`. `chars`: el tamaño del apartado tal como lo devuelve `hebra_read_note` con ese `heading` (subapartados incluidos). `occurrence` solo sale en los encabezados cuyo título se repite en la nota, y es el valor para `headingOccurrence` (se cuenta sobre TODOS los encabezados, no sobre los filtrados por `maxLevel` ni sobre la página). Sin cuerpo. Errores: `not_found` (oculta, en la papelera o inexistente), `note_locked`, `invalid_input` (también un `cursor` de otra revisión: la nota cambió entre páginas). |
| `hebra_list_tags` | `limit?` (1-500; sin él, todas), `cursor?` | `{tags: [{tag, count}], nextCursor}` (anidadas como `a/b`) |
| `hebra_list_properties` (D23) | `key?`, `limit?` (1-500, def. 100), `cursor?` | Sin `key`: `{keys: [{key, count}], nextCursor}`, las claves del frontmatter con su recuento de notas (una clave definida sin valor cuenta). Con `key`: `{values: [{value, count}], nextCursor}`, sus valores no vacíos con su recuento (`null` y `~` de YAML salen como texto, como en el motor). Las claves se guardan en minúsculas y `key` se pasa a minúsculas. En orden binario. Solo notas visibles (§6.3). La página se corta antes de 100 000 caracteres, con `nextCursor` (abajo). |
| `hebra_query_properties` (D23) | `filters?` (hasta 32, todos a la vez: `[{key, op, value?}]`), `folder?`, `subfolders?`, `sort?: {key?, direction?, empty?}`, `properties?` (hasta 32 claves), `limit` (1-100, def. 50), `cursor?`, `fields?` (subconjunto de `title`, `folderPath`, `properties`; `id` siempre) | `{notes: [{id, title, folderPath, properties: {clave: [valores]}}], nextCursor}`. `op`, los de `PropsFilterOp` del motor: `equals`, `not-equals`, `contains`, `not-contains`, `greater-than`, `greater-or-equal`, `less-than`, `less-or-equal` (con `value`; sin él, `invalid_input`), `exists` y `missing` (sin `value`). `equals` y `contains` no distinguen mayúsculas ASCII; las comparaciones son numéricas si los dos lados son números y por texto si no, así que valen para fechas ISO; `not-equals` y `not-contains` exigen que la nota tenga la propiedad; `null`, `~` y el valor vacío cuentan como sin valor. La clave `note.title` filtra por el título. `sort.key` ausente o `null`: por título; con clave, por su valor (`direction`, def. `ascending`; con varios valores, el menor o el mayor), y las notas sin ella, por título, al final o al principio (`empty`, def. `last`). `properties`: las claves cuyos valores devolver; ausente, las de `filters` y `sort`. Una clave sin valor sale `[]`. Sin `filters`, todas las notas. La página se corta antes de 100 000 caracteres, con `nextCursor`, y un cursor deja de valer si cambia el modo del orden de la clave (abajo). |
| `hebra_list_folders` | `limit?` (1-500; sin él, todas), `cursor?` | `{folders: [{id, path, count}], nextCursor}` |
| `hebra_links` | `id`, `limit?` (1-200; sin él, todo), `cursor?` | `{outgoing: [{ref, resolvedId?, title?}], backlinks: [{id, title}], nextCursor}` |
| `hebra_create_note` | `body` (Markdown; el primer H1 es el título, como en Hebra; si existe, el `title:` del frontmatter manda sobre el H1), `folder?` (ruta existente; por defecto, la raíz), `operationId?` (MCP-01, 20 dic 2026: el mismo registro que `hebra_append_to_note`; reintentar con el mismo no crea otra nota durante 24 h y devuelve la primera con `replayed: true`; con otra petición, `operation_id_reused`). `body` ≤ `NOTE_BODY_MAX_BYTES` (2 MiB del sobre del relé menos 64 KiB y 28 bytes, en bytes del JSON) | `{id, title, folderPath, replayed?}` |
| `hebra_append_to_note` | `id`, `text` (≤ 1 MiB en bytes del JSON, `APPEND_TEXT_MAX_BYTES`; el cuerpo resultante ≤ `NOTE_BODY_MAX_BYTES`), `heading?` y `headingOccurrence?` (D11: con `heading`, el texto va al FINAL de ese apartado, subapartados incluidos; sin él, al final de la nota, como siempre), `operationId?` (≤ 200; opcional, 10 oct 2026, ampliación de D2 y D11) | `{id, outcome: "saved" \| "merged" \| "conflict_copy", copyId?, revision?, totalChars?, appended?: {chars, tail, line, heading?}, replayed?}`. Con `saved`, prueba de lo guardado leída del cuerpo guardado: `revision` (la nueva, válida como `expectedRevision`), `totalChars` (tamaño del cuerpo guardado) y `appended`: `chars` (tamaño del texto insertado), `tail` (sus últimos 200 caracteres como quedaron en la nota), `line` (línea, 1-based, donde empieza) y `heading` (el título del apartado, solo si se pidió). Con `conflict_copy` no hay prueba: el texto fue a la copia. Con `operationId`, un reintento con la misma petición (mismo `id`, `text`, `heading` y `headingOccurrence`) devuelve lo anotado en el registro con `replayed: true` y sin volver a escribir ni esperar ronda (una copia de conflicto de la ronda, también anotada); recuperado del estado `started`, sin `appended`. `merged` (D25): en una nota de ESPACIO que cambió desde la lectura, el texto añadido encajó y el motor lo guardó combinado con el actual en la misma nota, sin copia; `revision`, `totalChars` y `appended` son los de lo guardado. Si no encaja, `conflict_copy` como siempre. Errores nuevos: `heading_not_found`, `ambiguous_heading` (con `candidates`), `operation_id_reused` (mismo `operationId` con otra petición o de otra herramienta), y los de siempre (`not_found`, `note_locked`; `invalid_input` con un `operationId` vacío o de más de 200). |
| `hebra_edit_note` | `id`, `edits: [{find, replace}]` (1-50; `find` no vacío; `find` + `replace` de todas ≤ 100 000 caracteres), `expectedRevision`, `operationId` (≤ 200) | `{id, outcome: "saved" \| "merged" \| "conflict_copy", revision?, totalChars?, applied?: [{chars, tail?, moved?}], copyId?, replayed?, sync, syncError?}`. Con `saved` (D11), prueba de lo guardado: `totalChars` (tamaño del cuerpo guardado) y `applied`, una entrada por sustitución en el orden de `edits`: `chars` (tamaño de su `replace`) y `tail` (sus últimos 200 caracteres leídos del cuerpo guardado); `moved: true` en lugar de `tail` si el reordenado de tareas desplazó la línea y el `replace` ya no está donde le tocaba. Un `replace` vacío da `{chars: 0, tail: ""}`. Con `conflict_copy`, sin prueba. `merged` (D25): en una nota de ESPACIO que otro miembro cambió desde la lectura, la edición encajó y el motor la guardó combinada con ese cambio en la misma nota, sin copia; el texto guardado no es el que calculó la herramienta, y `revision`, `totalChars` y `applied` son los de lo guardado; si no encaja, `conflict_copy`. Un reintento (`replayed`) devuelve lo que se guardó en el registro; una entrada anterior a D11 o recuperada del estado `started` no trae `applied`. Errores: `revision_conflict`, `no_match` / `ambiguous_match` / `overlapping_edits` (con `edit`: índice), `note_locked`, `operation_id_reused`, `not_found`. |
| `hebra_replace_in_notes` (D14) | `mode` y los campos de ese modo (cualquier otro, o uno que falte, `invalid_input`). `simulate`: `pattern` y `regex?`/`caseSensitive?` (como `hebra_grep`), `replacement` (≤ 10 000; con `regex`, `$1`…`$99`, `$<nombre>`, `$&` y `$$`), ámbito `folder?`/`subfolders?`/`tag?` (como `hebra_grep`) e `ids?` (≤ 200), `maxNotes?` (1-200, def. 200), `limit?` (1-200, def. 50), `after?` (`continueAfter` de otra simulación). `preview`: `planId`, `cursor`, `limit?`. `apply`: `planId`, `operationId` (≤ 200). `undo`: `planId` | `simulate`/`preview`: `{mode, planId, expiresAt, notes: [{id, title, isConflictCopy, matches, changes: [{line, column, before, after}]}], nextCursor}` y, solo en `simulate`, `planNotes`, `planMatches` (de todo el plan), `cutoff` (`maxNotes`, `time`, `size` o `null`), `continueAfter` (o `null`) y `skipped?: [{id, title, reason: "too_large" \| "too_slow"}]`. `planId` `null` si no cambiaría ninguna nota. `changes`: las 3 primeras líneas que cambian, con la línea del cuerpo base, la columna de la primera diferencia y el texto antes y después (300 caracteres alrededor de esa columna). `apply`: `{mode, planId, complete, replayed?, undone?, notes: [{id, title, outcome: "applied" \| "already" \| "merged" \| "conflict_copy" \| "locked" \| "pending", revision?, totalChars?, bodySha256?, copyId?}], sync, syncError?}`; `complete` no cuenta lo pendiente que ya no es visible, y con `undone` (deshecho) es `true`. `undo`: `{mode, planId, complete, notes: [{id, title, outcome?: "restored" \| "already" \| "changed" \| "locked" \| "pending", revision?, totalChars?, bodySha256?, copyId?, copyOutcome?: "trashed" \| "already" \| "changed"}], sync, syncError?}`. Títulos cortados a 200 caracteres. `merged` (D25): una nota de ESPACIO que cambió entre simular y aplicar y cuyo resultado encajó con el cambio ajeno; se guardó combinada en la misma nota, así que lo guardado no es el cuerpo simulado (`revision`, `totalChars` y `bodySha256` son los de lo guardado); `undo` la devuelve al cuerpo previo a la combinación. Errores: `invalid_input`, `plan_not_found` (no existe, otra biblioteca u, en `preview` y `apply`, otra configuración de privados), `plan_expired` (la hora para aplicar o reanudar, o los 7 días para deshacer), `plan_already_applied` (otro `operationId`), `operation_id_reused` (el de otra escritura), `privacy_config_unresolved`. |
| `hebra_move_note` | `id`, `folderId` (`"root"` = raíz), `expectedRevision?` (D23) | `{id, folderPath, favorite, archived, sync, syncError?}`. Con `expectedRevision` (la `revision` de `hebra_read_note` o de una edición), si el texto cambió desde entonces, `revision_conflict` sin mover; ver «Cambios de estado de una nota» abajo. |
| `hebra_set_favorite` | `id`, `favorite` | igual que `hebra_move_note`. Solo cambia el bit `favorite` (`noteSetFavorite`): marcar una nota sin sitios la deja en el anclado heredado (lista general y carpeta actual, §26.2 de Hebra), con sitios no los toca, y desmarcar los quita todos; los sitios concretos se eligen en la app |
| `hebra_set_archived` | `id`, `archived` | igual que `hebra_move_note` |
| `hebra_set_hidden` (D23) | `id`, `hidden` | igual que `hebra_move_note`, más `hidden` (la marca propia de la nota). Oculta o muestra la nota en el listado general de Hebra: una preferencia de vista, no privacidad (§13.7). Idempotente. Errores: `not_found` (oculta por privacidad, en la papelera o inexistente, igual). |
| `hebra_clear_conflict` (D23) | `id` | igual que `hebra_move_note`, más `cleared`. `cleared: true`: la copia de conflicto deja de serlo. `cleared: false`: no era copia (o ya estaba resuelta), sin escribir. El cuerpo no cambia y la salida no nombra la nota original. Errores: `not_found`, como `hebra_set_hidden`. |
| `hebra_trash_note` | `id` (nota visible, o ya en la papelera y visible allí), `expectedRevision?` (D23) | `{id, trashed: true, sync, syncError?}`. Idempotente. Reversible con `hebra_restore_note` o desde Hebra. Con `expectedRevision`, como `hebra_move_note`. |
| `hebra_restore_note` | `id` (nota de la papelera visible, o viva y visible), `expectedRevision?` (D23) | igual que `hebra_move_note`: a su carpeta si sigue viva; si no, a la raíz (como Hebra). Idempotente. Con `expectedRevision`, como `hebra_move_note`; solo sirve la revisión leída ANTES de mandarla a la papelera (`hebra_list_trash` no da revisión y `hebra_read_note` no lee una nota de la papelera): sin ella, se saca sin esa comprobación. |
| `hebra_list_trash` | `kind?` (D23: `notes`, def., o `folders`), `cursor?`, `limit` (1-100, def. 50); orden: la última en entrar primero | `{notes: [{id, title, folderPath, tags, excerpt, trashedAt, updatedAt, isConflictCopy}], nextCursor}`. `folderPath`: donde quedará al restaurarla. Sin recuento. Con `kind: "folders"` (`foldersTrashList` del motor): `{folders: [{id, name, path, trashedAt}], nextCursor}`; `path`, la ruta que tenía al borrarla (desde la carpeta viva más cercana; un antecesor purgado no consta). Se filtra con `TrashFilter.restoreFolderOf`: una carpeta privada, o dentro de una privada (viva o también en la papelera), no sale ni cuenta; se pagina aquí, sin `nextCursor` si solo quedan ocultas. |
| `hebra_note_authors` (D23) | `id`, `space?` | `{id, lastEditor: {accountId, name, role, isSelf, actorKind?} \| null, declaredAuthorId, mismatch, namesResolved}`. `noteAuthors` del motor devuelve IDs de CUENTA (`relay_author_id`, el que sella el relé, y `author_id`, el del sobre), no de dispositivo; se cruzan con el directorio de `hebra_list_organizations` (`name` de cualquier organización de la persona; `role` SOLO el de la organización dueña del espacio de la nota, `null` si la cuenta no es miembro de ella o no se sabe cuál es; `isSelf`; `null` si no se conocen o no hay directorio, sin inventar). En la biblioteca personal, una nota sin subir o una copia de conflicto, `lastEditor: null`. Nota oculta, en la papelera o inexistente: `not_found` igual, sin pedir el directorio. |
| `hebra_list_files` | `folder?` (ruta, como en `hebra_list_notes`), `subfolders?` (con `folder`, incluye su subárbol; def. `false`), `name?` (subcadena del nombre, sin distinguir mayúsculas, 1–255 caracteres), `trashed?` (`true` lista los de la papelera; def. `false`, los vivos), `limit` (1-100, def. 50), `cursor?`; orden: los vivos por nombre normalizado (NFC y en minúsculas, comparado por unidades de código) y después por id; los de la papelera, el último en entrar primero y, a igual fecha, por id descendente (como el motor de Hebra y `hebra_list_trash`). La lista se recalcula en cada página: un fichero que se renombra en Hebra entre dos páginas puede salir dos veces o no salir | `{files: [{id, name, folderPath, mimeType, byteLength, updatedAt, trashedAt}], nextCursor}`. `folderPath`: donde está o, en la papelera, donde volverá al restaurarlo; `mimeType` y `byteLength`: `null` si el almacén no los sabe; `trashedAt`: `null` en los vivos. Sin recuento, sin SHA-256 y sin contenido. Errores: `invalid_input` (el `name` o el `cursor`). |
| `hebra_trash_file` | `id` (fichero suelto visible, vivo o ya en la papelera) | `{id, trashed: true, sync, syncError?}`. Idempotente: uno que ya está en la papelera se queda como está, sin escribir. Reversible con `hebra_restore_file` o desde Hebra. Errores: `not_found` (oculto, inexistente o un id que no es de un fichero suelto, todos igual). |
| `hebra_restore_file` | `id` (fichero suelto visible, de la papelera o vivo) | `{id, folderPath, sync, syncError?}`: a su carpeta si sigue viva; si no, a la raíz (como Hebra). Idempotente: uno vivo se queda como está, sin escribir. Errores: `not_found`, igual que `hebra_trash_file`. |
| `hebra_read_file` (D15) | `id` (fichero suelto visible y VIVO), `offset?` (carácter por el que empezar, def. 0), `maxChars?` (1–100 000, def. 100 000; se validan también con imágenes y PDF) | Un bloque `{id, name, folderPath, mimeType, byteLength, sha256, updatedAt}` y el contenido: imagen PNG, JPEG, GIF o WebP como `image` (base64 + `mimeType`); PDF como `resource` embebido (blob base64 + URI opaca `hebra-file:<sha256>`); texto (texto plano, Markdown, CSV, JSON y YAML: un `.base` de Obsidian Bases o un `.yaml` salen como `text/yaml`), con `totalChars`, `truncated` y `nextOffset` en el bloque y el tramo de texto detrás, como `hebra_read_attachment`. `sha256`: el de los bytes devueltos, la base de `hebra_replace_file_text`. `folderPath`, como en `hebra_list_files`. Errores: `not_found` (oculto, inexistente, lápida, en la papelera o un id que no es de un fichero suelto, todos igual), `file_too_large` (`byteLength`, `maxBytes`: más de 5 MiB; si el almacén ya sabe el tamaño, sin bajar nada), `file_type_not_allowed` (`mimeType?`), `file_unavailable` (los bytes no están y no se pudieron bajar), `invalid_input`. |
| `hebra_replace_file_text` (D15) | `id`, `expectedSha256` (el `sha256` de `hebra_read_file`; acepta mayúsculas y el prefijo `sha256:`), `text` (el contenido ENTERO nuevo, UTF-8, hasta 1 000 000 bytes, sin NUL ni suplentes sueltos) **o** `undoOperationId` (el `operationId` de un reemplazo anterior de ESTE fichero, 7 días), exactamente uno; `operationId` (≤ 200) | `{id, outcome: "saved" \| "already", sha256, byteLength, mimeType, previousSha256, replayed?, sync, syncError?}`. `saved`: escrito; `sha256` y `byteLength`, leídos de lo guardado (el hash de la fila y los bytes de ese blob), valen como base del siguiente; `previousSha256`, el de antes. `already`: el fichero ya tenía ese contenido (no escribe, sea cual sea la base). Mismo id, nombre y carpeta. Si el fichero empieza por un BOM y `text` no empieza por U+FEFF, se le antepone (la lectura lo quita; revisión M2). Errores: `file_changed` (el contenido actual no es el de `expectedSha256` o, al deshacer, ya no es el que dejó el reemplazo que se deshace, revisión M1; nada escrito), `not_found` (como `hebra_read_file`, también si el contenido nuevo dejaría el fichero oculto, §6.3), `file_type_not_allowed` (el fichero no es de texto), `file_too_large` (`byteLength`, `maxBytes`: el texto o el fichero actual; si el almacén ya sabe el tamaño, sin bajar ni leer nada), `file_unavailable`, `operation_id_reused`, `invalid_input` (también un `undoOperationId` del que no queda copia: equivocado, de otro fichero, caducado a los 7 días o recortado por el tope de 200 entradas y 50 000 000 bytes; los cuatro responden igual a propósito, para no decir si ese `operationId` tocó otro fichero, quizá oculto, y quien lo pide solo puede decir «ya no se puede deshacer desde aquí»; o un texto que empezaría como la firma de una imagen o un PDF). |
| `hebra_create_file` (D17) | `folder?` (ruta) **o** `folderId?` (id; `"root"` = raíz), como mucho uno; sin ninguno, la raíz; `name` (con extensión; 1–255 caracteres tras recortar; sin `/`, `\|`, `[`, `]`, `\`, `#`, saltos de línea, caracteres de control ni de formato invisibles), `text` (el contenido entero, UTF-8, hasta 1 000 000 bytes, sin NUL ni suplentes sueltos), `operationId` (≤ 200) | `{id, name, folderPath, sha256, byteLength, mimeType, outcome: "saved", replayed?, sync, syncError?}`: el fichero nuevo, con `sha256` y `byteLength` leídos de lo guardado (valen como `expectedSha256` de `hebra_replace_file_text`) y el tipo de su extensión (`.base`, `.yaml`, `.yml`: `text/yaml`; `.json`: `application/json`, o `text/plain` si no se lee como JSON; `.csv`: `text/csv`; `.txt`: `text/plain`). Sin BOM añadido; no valida el YAML. Errores: `file_type_not_allowed` (extensión distinta de `.base`, `.yaml`, `.yml`, `.json`, `.csv` o `.txt`, sin distinguir mayúsculas, o sin extensión; un `.md` también: es una nota, `hebra_create_note`), `file_too_large` (`byteLength`, `maxBytes`), `invalid_input` (nombre, texto u `operationId` inválidos; `folder` y `folderId` a la vez; un texto que empieza como la firma de una imagen o un PDF), `not_found` (carpeta oculta o inexistente, igual), `file_exists` (`id`: el fichero VIVO y VISIBLE de esa carpeta con ese nombre, sin distinguir mayúsculas), `file_name_unavailable` (el fichero quedaría oculto, §6.3; sin detalles), `operation_id_reused`. |
| `hebra_rename_file` (D17) | `id` (fichero suelto visible y VIVO, cualquier tipo), `name` (las reglas de `hebra_create_file`, con la MISMA extensión, comparada sin distinguir mayúsculas), `operationId` (≤ 200) | `{id, name, folderPath, sha256, byteLength, mimeType, outcome: "saved" \| "already", relinked?, replayed?, sync, syncError?}`. `already`: ya tenía exactamente ese nombre (no escribe, `relinked: 0`). `byteLength` y `mimeType` salen de la fila de `blobs` (sin leer los bytes; `null` si este dispositivo no la tiene; el tipo, por la extensión si la fila no dice nada útil, como `hebra_read_file`). `relinked` (D23): cuántas notas vivas y visibles que lo incrustaban como `![[nombre]]` quedaron con el nombre nuevo, en la misma escritura; juzgadas por la puerta final por su id (si alguna ya no se ve, `not_found`); ausente si no consta (un reintento recuperado del estado `started` o un registro antiguo sin esos ids): nunca un recuento sin juzgar. Se quedan sin tocar un `[[nombre]]`, una ruta escrita a mano, las notas de la papelera y las bloqueadas: ver el apartado Renombrar arregla las notas, abajo. Errores: `not_found` (origen oculto, inexistente, lápida o en la papelera, todos igual; también si el nombre nuevo lo dejaría oculto, §6.3), `invalid_input` (otra extensión, nombre inválido), `file_exists` (`id`: otro fichero VIVO y VISIBLE de la carpeta con ese nombre; con notas que arreglar, también de otra carpeta), `operation_id_reused`, `too_many_linked_notes` (D23: tendría que reescribir más de 5 000 notas; no se escribió nada), `writer_outdated` (en un lector cuyo escritor es de una versión anterior; no se escribió nada). |
| `hebra_move_file` (D17) | `id` (fichero suelto visible y VIVO, cualquier tipo), `folder?` **o** `folderId?` (como en `hebra_create_file`; sin ninguno, la raíz), `operationId` (≤ 200) | Igual que `hebra_rename_file`, sin `relinked`; `already`: ya estaba en esa carpeta. Errores: `not_found` (origen como en `hebra_rename_file`; carpeta oculta o inexistente, igual que `hebra_move_note`), `file_exists` (en el destino ya hay uno VIVO y VISIBLE con ese nombre), `invalid_input`, `operation_id_reused`. |
| `hebra_duplicate_file` (D17) | `id` (fichero suelto visible y VIVO, cualquier tipo, hasta 5 MiB), `name` (como en `hebra_rename_file`: la misma extensión que el original), `folder?` **o** `folderId?` (sin ninguno, la carpeta del original), `operationId` (≤ 200) | Igual que `hebra_create_file`: un fichero NUEVO (otro `id`) con los mismos bytes (mismo `sha256`) y el tipo de su contenido. Errores: los de `hebra_rename_file` (también `not_found` si el nombre nuevo lo dejaría oculto) y los de la carpeta de `hebra_move_file`, más `file_too_large` (`byteLength`, `maxBytes`) y `file_unavailable` (los bytes no están aquí y no se pudieron bajar). |
| `hebra_import_office` (D27) | `dataBase64` (con `name`) o `fileId`, exactamente uno; `folder?` o `folderId?`, como mucho uno; `mode?` (`convert-and-keep` por defecto, `convert-only` o `keep-only`); `preview?`; `operationId` (obligatorio salvo con `preview`); `space?` | `{format, mode, outcome, convertible, reason?, losses, note?, convertedFile?, original?, replayed?, sync, syncError?}`. Errores: `invalid_input`, `unsupported_format`, `file_too_large`, `not_found`, `capacity_wait_timeout`, `operation_id_reused`. Detalle en D27. |
| `hebra_list_versions` | `id`, `limit?` (1-200, def. 50), `cursor?` | `{id, versions: [{versionId, createdAt, byteLength}], nextCursor}`, la más reciente primero, sin cuerpo ni `cause`. Un `cursor` cuya versión ya no existe: `invalid_input`. Con `space` (D26): `{id, source: "server", recording: "on"\|"quota", purged: {accountId, actorKind, name, isSelf, at}\|null, namesResolved, versions: [{versionId, createdAt, windowStart, windowEnd, byteLength\|null, editedBy: [{accountId, actorKind, name, isSelf}]}], nextCursor}` (`versionId` = `rev` del relé; cursor `vs1.…`); si el relé no lo da, lo de siempre más `source: "local"` y `sourceReason` (`not_found`, `offline`, `rate_limited`, `failed`, `locked`). Con `space` y un cursor `v1.…`, las locales con `source: "local"`. Si agota las 12 páginas del relé que mira por llamada sin llenar la página (muchas versiones privadas seguidas), devuelve las que tenga y `nextCursor` sigue por donde se quedó: `null` es siempre el final. |
| `hebra_read_version` | `id`, `versionId`, `authors?` (D26), `source?` (`server`\|`local`, solo con `space`; `server` sin `space`, `invalid_input`) | `{id, versionId, createdAt, byteLength, body}`. Con `space` y del relé: `{id, source: "server", versionId, createdAt, windowStart, windowEnd, byteLength, editedBy, namesResolved, body}` y, con `authors: true`, `authorRuns: [{text, kind: "account"\|"unconfirmedOwner"\|"previousText", author, accountId, actorKind, isSelf, confirmed}]\|null` y `changedBy` (lo mismo sin `text`), los dos `null` con `authorsReason` (`too_large`: más de 500 versiones o de 2 MiB de sobres; `busy`: otra lectura de autores de la cuenta en curso). Sin `source`, si el relé no la da, lo de siempre con `source: "local"` y `sourceReason`; con `source: "server"`, `history_unavailable` con `sourceReason`. Una versión que no existe, ilegible o con etiqueta privada: `not_found`. |
| `hebra_restore_version` | `id`, `versionId`, `expectedRevision`, `operationId` (≤ 200), `source?` (como en `hebra_read_version`) | igual que `hebra_edit_note` (también `merged`, D25: un cambio de otro miembro en una nota de espacio se combina con la versión restaurada en vez de dejar una copia), con los mismos errores salvo los de las sustituciones, y sin `totalChars` ni `applied` (D11: la prueba de lo guardado es solo de `hebra_append_to_note` y `hebra_edit_note`). Con `space` (D26), además `source` (`server` o `local`); una versión local solo con `source: "local"` explícito. Sin `source` o con `"server"`, si el relé no da la versión: `history_unavailable` con `sourceReason` (como en `hebra_list_versions`), sin escribir nada. |
| `hebra_list_attachments` | `id`, `limit?` (1-200; sin él, todos), `cursor?` | `{id, attachments: [{attachmentId, name, mimeType, byteLength}], nextCursor}` en el orden del cuerpo. `attachmentId`: el SHA-256 del adjunto; `name`: el alias `\|nombre` del cuerpo o `null`; `mimeType` (orientativo) y `byteLength`: `null` si no se saben sin bajarlo. Errores: `not_found`, `note_locked`, `invalid_input` (un `cursor` cuyo adjunto ya no está). |
| `hebra_read_attachment` | `id`, `attachmentId`, `offset?` (carácter por el que empezar, def. 0), `maxChars?` (1–100 000, def. 100 000). Solo cambian el resultado en los adjuntos de texto, pero se validan siempre: fuera de rango, `invalid_input`, también con imágenes y PDF. `attachmentId` acepta mayúsculas y el prefijo `sha256:`; si no es un SHA-256 en hexadecimal, `not_found`. | Imagen, PDF: un bloque `{id, attachmentId, name, mimeType, byteLength}` y el contenido íntegro como `image` (base64 + `mimeType`) o `resource` embebido (blob base64 + URI opaca `hebra-attachment:<sha256>`). Texto, Markdown, CSV, JSON: bloque `{id, attachmentId, name, mimeType, byteLength, totalChars, truncated, nextOffset}` y el texto. Para leer el resto: `offset = nextOffset`. Errores: `invalid_input`, `not_found`, `note_locked`, `attachment_too_large` (`byteLength`, `maxBytes`), `attachment_type_not_allowed` (`mimeType?`), `attachment_unavailable`. |
| `hebra_create_folder` | `name` (1–255 caracteres tras recortar los espacios de los extremos; sin `/`, caracteres de control ni de formato invisibles, categoría Cf), `parent?` (ruta existente, como `path` de `hebra_list_folders`) **o** `parentId?` (id; `"root"` = raíz), como mucho uno; sin ninguno, la raíz | `{id, path, created, sync, syncError?}`. Idempotente: si bajo ese padre ya hay una carpeta VISIBLE con ese nombre (NFC, sin espacios en los extremos y sin distinguir mayúsculas, como compara Hebra), la devuelve con `created: false`. Errores: `not_found` (padre oculto o inexistente), `folder_unavailable` (D9: ruta privada o choque con algo no visible), `invalid_input`. |
| `hebra_rename_folder` | `folderId`, `name` (las mismas reglas) | `{id, path, renamed, sync, syncError?}`. Idempotente: el nombre que ya tiene responde `renamed: false` sin escribir. Errores: `not_found` (oculta o inexistente), `folder_name_taken` (hermana VISIBLE con ese nombre), `folder_unavailable` (D9), `invalid_input` (también la raíz). |
| `hebra_trash_folder` (D29) | `folderId` (de `hebra_list_folders`), `space?` | `{id, trashed: true, changed, sync, syncError?}`, sin ruta ni nombre. Manda a la papelera la carpeta con sus subcarpetas y lo que tienen vivo (notas y ficheros sueltos), como la app; lo que el MCP no ve va con ella y sigue oculto. Idempotente: una que ya está en la papelera (y se ve en ella) responde `changed: false` sin escribir. `sync` es el de la fila de la carpeta. Reversible con `hebra_restore_folder` o desde Hebra; nada purga. Errores: `not_found` (oculta, inexistente, lápida o un id que no es de carpeta, todo igual), `folder_unavailable` (D9: la carpeta está en una ruta privada configurada o tiene una por debajo), `invalid_input` (la raíz). |
| `hebra_restore_folder` (D29) | `folderId` (de `hebra_list_trash` con `kind: "folders"`), `space?` | `{id, path, restored, sync, syncError?}`: `path` es su ruta al volver. Saca la carpeta con sus subcarpetas del mismo borrado y lo que entró con ellas (lo que ya estaba en la papelera antes se queda), y las antecesoras que también estuvieran en la papelera. Idempotente: una viva y visible responde `restored: false`. Errores: `not_found` (también una de la papelera que el filtro de la papelera no deja ver, la misma regla que `hebra_list_trash`), `folder_unavailable` (su ruta original es privada o tiene una ruta privada configurada por debajo), `invalid_input` (la raíz). |
| `hebra_edit_sheet`: `setValidation` y `clearValidation` (D30) | En `ops`: `setValidation` `{sheet, range, list \| source, allowBlank?, showList?, expect?}` (exactamente uno de `list`, hasta 255 valores de 1 a 255 caracteres sin comas ni saltos de línea, o `source`, una celda o dos esquinas A1 de la misma hoja; `allowBlank` y `showList` por defecto `true`); `clearValidation` `{sheet, range, expect?}`. `range`: una celda, dos esquinas, columnas (`C:C`) o filas enteras | Lo de cualquier lote de `hebra_edit_sheet` (D28). La validación queda como la guarda la app: tipo `list`, `formula1` `"a,b,c"` o `$A$1:$A$5`, `showError: true`, `errorStyle: "stop"`. Errores (`batch_invalid` con `opIndex` y `path`, sin escribir): sin `expectedRevision` ni `expect` (`ops.N`), con `expect` y sin `expectedLayout` (`expectedLayout`), una hoja que no existe o creada en el lote (`ops.N.sheet`), un rango fuera de la hoja o que ya toca otra validación distinta (`ops.N.range`), detrás de insertar o borrar filas o columnas de la misma hoja (`ops.N`), y los motivos de la app (`La lista es demasiado larga`, más de 255 caracteres). Un `expect` que no casa: `precondition_failed` con `target: "ops.N"`. |
| `hebra_add_attachment` | `id`, `name` (1–255 caracteres tras recortar; sin `\|`, `[`, `]`, `\`, `#`, saltos de línea, caracteres de control ni de formato invisibles, Cf), `dataBase64` (base64 estándar; se ignoran espacios y saltos de línea), `mimeType?` (decide entre los tipos de texto, como en la lectura), `heading?` y `headingOccurrence?` (D11, ampliado el 11 oct 2026: como en `hebra_append_to_note`), `operationId` (≤ 200) | `{id, outcome: "saved" \| "conflict_copy", attachmentId, markdown, placed?, revision?, copyId?, replayed?, sync, syncError?}`. `attachmentId`: el SHA-256 de los bytes; `markdown`: la referencia añadida, `![[sha256:<attachmentId>\|<name>]]`. Con `heading`, la referencia va al final de ese apartado (subapartados incluidos) en vez de al final de la nota, y un guardado nuevo trae `placed: {line, heading}` (línea de la referencia y apartado, leídos del cuerpo guardado; un reintento servido por el registro no lo trae). `heading` (tal cual, mayúsculas incluidas) y `headingOccurrence` entran en la huella del `operationId`: el mismo id con otro apartado, o con el mismo título en otras mayúsculas, es `operation_id_reused`. `placed` solo sale con un guardado nuevo (`saved`, no `replayed`) y su línea se lee del cuerpo guardado. Errores: `not_found`, `note_locked`, `heading_not_found`, `ambiguous_heading` (`candidates`), `writer_outdated` (solo con `heading`, en un lector cuyo escritor es de una versión anterior; no se escribió nada), `attachment_too_large` (`byteLength`, `maxBytes`), `attachment_type_not_allowed` (`mimeType?`), `operation_id_reused`, `invalid_input`. |
| `hebra_jd_new_id` (D18) | `mode` y los campos de ese modo (cualquier otro, o uno que falte, `invalid_input`). `simulate`: `category` (dos cifras, una categoría que ya existe), `title` (≤ 1 000), `systemId?` (con varios sistemas, `D01`), `createFolder?` (def. `true`), `jdexFolderId?` y `templatesFolderId?` (≤ 200; si no son las `00.00` y `00.03` que se detectan en `00-09/00`; `jdexFolderId` tiene que ser una carpeta visible con el prefijo `00.00`, si no `jdex_not_found`). `apply`: `planId`, `operationId` (≤ 200) | `simulate`: `{mode, planId, expiresAt, id, system, noteName, folderName, category: {number, label, folderId}, resolved: {jdex: {id, name}, templates: {id, name} \| null}, template: {source: "templates-folder" \| "builtin", noteName?, noteId?}, writes}`. `writes`, en orden: `{kind: "ensure_note", folderId, title, body}` (la nota del JDex con el cuerpo que se escribirá; al aplicar se le añade `title:` en el frontmatter para que Hebra derive exactamente ese título) y `{kind: "ensure_folder", parent: {folderId}, name}` (la carpeta del ID). No escribe ninguna nota ni carpeta; además de lo que comprueba el motor, rechaza lo que Hebra rechazaría al aplicar, porque la nota va antes que la carpeta: un nombre de carpeta que no vale (`invalid_title`), una ruta privada o un choque con algo oculto (`folder_unavailable`), un cuerpo con una etiqueta privada (`not_found`, decisión 4 de D2) o de más de 100 000 caracteres (`invalid_input`). `apply`: `{mode, planId, id, noteName, folderName, created: [{kind, id, name}], existing: [{kind, id, name}], replayed?, sync, syncError?}`. Errores, los del motor con su código y sin su mensaje: `jdex_not_found` (no hay JDex visible, o el indicado no se ve: igual), `templates_not_found`, `category_not_found` (también una categoría que entera es privada), `category_folder_not_found` (la categoría no tiene carpeta; con `createFolder: false` no hace falta), `category_has_hidden` (la categoría tiene algo que no se ve, D18), `category_full`, `id_taken`, `invalid_title` (vacío, con `/`, o un nombre que no vale como carpeta), `plan_stale` (al aplicar, algo cambió desde la simulación: otra carpeta o nota con ese ID, la carpeta del JDex o de la categoría ya no está, la categoría tiene ahora algo oculto, la nota de la plantilla cambió o ya no se ve; no se escribe nada). Y `plan_not_found` (no existe, otra biblioteca u otra configuración de privados), `plan_expired` (más de una hora desde la simulación), `operation_id_reused`, `privacy_config_unresolved`. |
| `hebra_jd_audit` (D18) | `jdexFolderId?`, `templatesFolderId?` (como en `hebra_jd_new_id`), `limit?` (1-500, def. 200), `cursor?` | `{resolved: {jdex, templates}, findings: [{kind, number?, paths, message, informative?}], problems, notChecked, nextCursor}`. La auditoría del motor (`auditSystem`) sobre lo visible, en solo lectura y en la instancia que recibe la llamada. `kind`: `duplicate-id` (dos carpetas o dos notas con el mismo ID, también con el mismo nombre), `folder-without-note`, `note-without-folder` (informativo), `name-mismatch`, `reserved-used-as-content`, `header-with-files`, `out-of-parent`, `misplaced-number`, `malformed-number`, `structure-without-note` y `pattern-missing`, con los del motor. `paths`: rutas de la biblioteca (una nota, con su nombre de fichero `.md`). `problems`: los que no son informativos, de toda la auditoría. `notChecked`: lo que no comprueba: `frontmatter-mismatch` y `missing-description` (necesitan el frontmatter YAML con sus tipos, y hebra-mcp no tiene un analizador de YAML, B4 de D15; del frontmatter solo se lee `tipo`, para que un ID retirado no salga como nota sin carpeta), `inbox-stale` (la fecha de los ficheros del inbox) y `missing-folder` (las carpetas configuradas del plugin: aquí se detectan). Los ficheros de cada carpeta, que el motor mira en los números de gestión y las cabeceras, son las notas y los ficheros sueltos visibles. Sin los arreglos (`fix`): no arregla nada. Errores: `jdex_not_found`, `templates_not_found`, `invalid_input` (cursor), `privacy_config_unresolved`. |
| `hebra_jd_move` (D19) | `mode` y los campos de ese modo (cualquier otro, o uno que falte, `invalid_input`). `simulate`: `kind` (`note`, `file` o `folder`), `id` (de la nota, del fichero de `hebra_list_files` o de la carpeta), `toId` (un ID con nota en el JDex, «21.34»), `subfolder?` (un nivel dentro de la carpeta del ID; se crea si falta), `as?` (nombre nuevo: el título de una nota, que se escribe en su `title:`; un fichero conserva la extensión), `systemId?`, `jdexFolderId?` (como en `hebra_jd_new_id`: una `00.00` visible). `apply` y `undo`: `planId`, `operationId` (≤ 200) | `simulate`: `{mode, planId, expiresAt, id, system, jdex: {id, name}, destination: {folderName, subfolder}, move: {kind, id, name, from: {folderId, folderPath}, to: {folderId, folderPath, name}}, createFolders: [{name, folderPath}]}`: qué se mueve, de dónde a dónde (`to.folderId` `null` si la carpeta se crea), con qué nombre, y las carpetas que se crean. No escribe nada en la biblioteca. `apply`: `{mode, planId, id, created: [{kind, id, name}], existing, moved: [{kind, id, fromName, toName}], alreadyDone, replayed?, sync, syncError?}`; `alreadyDone`, lo que un `apply` cortado ya había movido. `undo` (el plan aplicado, durante 7 días): `{mode, planId, restored, alreadyRestored, skipped: [{kind, id, fromName, toName, reason: "not_where_left" \| "destination_taken" \| "refused"}], replayed?, sync, syncError?}`; las carpetas que creó el plan se quedan. Errores, los del motor con su código y sin su mensaje: `source_not_found` (no existe, no se ve, está en la papelera o es una carpeta de primer nivel: todo igual), `id_not_found` (el ID no está en el JDex), `invalid_name`, `invalid_subfolder`, `destination_taken` (en el destino ya hay algo VISIBLE con ese nombre), `destination_inside_source`, `already_in_destination`, `category_folder_not_found` y `category_has_hidden` (si hay que crear la carpeta del ID), `plan_stale`, `jdex_not_found` (el `folder_has_hidden` del motor no sale nunca: ver D19); y `folder_unavailable` (una carpeta que no se puede mover así por la configuración, con la regla de `hebra_rename_folder`, o una subcarpeta que no se puede crear, como en `hebra_create_folder`), `destination_unavailable` (D19: una nota o un fichero que el destino dejaría oculto), `note_locked` (renombrar una nota bloqueada), `plan_not_found` (no existe, de otra biblioteca, otra configuración de privados, de `hebra_jd_new_id`, o sin aplicar al deshacer), `plan_expired` (más de una hora desde la simulación, o ya aplicado y con otro `operationId`), `operation_id_reused`, `privacy_config_unresolved`. |
| `hebra_list_organizations` (D22) | `limit?` (def. 50, máx. 100), `cursor?` | `{organizations: [{orgId, name, members: [{accountId, role, name, isSelf}], spaces: [{spaceId, name, granted}]}], nextCursor}`. Solo lectura, sin `space`: una organización no es un selector y ser miembro no concede contenido. Sin directorio, `organizations_unavailable` con `reason`. Detalle en §12.10, "Organizaciones". |
| `hebra_status` | nada | `{linked, lastSyncAt, lastSyncOutcome, pendingUpload, errorsByCode, writer: "this" \| "other_instance", revoked, revokedReason?, capabilities}`. `revokedReason` solo aparece con `revoked: true` (§12.9). `errorsByCode` suma a los del sync las aperturas fallidas de espacios con concesión en este proceso, por código (`space_quota_exceeded`, `space_key_unreadable`, `space_unavailable`, `space_access_denied`), sin ids ni nombres de espacio. Sin contenido de notas. |

Anotaciones MCP (2 oct 2026, decision D8; 3 oct 2026, D9; 9 oct 2026, D10; 10 oct 2026, D15; 12 oct 2026, D17; 19 oct 2026, D18; 21 nov 2026, D27 y D28):
- Las 53 herramientas declaran `annotations` en el esquema. **Lectura** (`readOnlyHint: true`): `hebra_search`, `hebra_grep` (D13), `hebra_list_notes`, `hebra_read_note`, `hebra_note_outline`, `hebra_list_tags`, `hebra_list_properties` (D23), `hebra_query_properties` (D23), `hebra_list_folders`, `hebra_links`, `hebra_status`, `hebra_list_trash`, `hebra_note_authors` (D23), `hebra_list_files`, `hebra_read_file` (D15), `hebra_list_versions`, `hebra_read_version`, `hebra_list_attachments`, `hebra_read_attachment`, `hebra_jd_audit` (D18), `hebra_list_spaces`, `hebra_list_organizations` (D22), `hebra_read_sheet` y `hebra_render_sheet` (D28).
- **Un ID nuevo del JDex** (D18): `hebra_jd_new_id`, escritura no destructiva e idempotente (`destructiveHint: false`, `idempotentHint: true`): simular no escribe nada, aplicar con el mismo `operationId` completa lo que falte sin duplicar, y solo crea (una nota y una carpeta nuevas).
- **Mover a un ID** (D19): `hebra_jd_move`, igual (`destructiveHint: false`, `idempotentHint: true`): simular no escribe nada, aplicar y deshacer con el mismo `operationId` no repiten nada, y mover no destruye contenido (se deshace con `undo`).
- **Escritura no destructiva** (`destructiveHint: false`): `hebra_move_note`, `hebra_set_favorite`, `hebra_set_archived`, `hebra_set_hidden` y `hebra_clear_conflict` (D23, idempotentes: repetirlas no vuelve a escribir), `hebra_trash_note`, `hebra_restore_note` (ambas idempotentes); `hebra_trash_file` y `hebra_restore_file` (`idempotentHint: true`: repetirlas no vuelve a escribir); `hebra_edit_note` y `hebra_restore_version` (con `idempotentHint: true` por el control de concurrencia y la revocación de `operationId`); `hebra_create_folder` y `hebra_rename_folder` (`idempotentHint: true`: repetirlas no crea otra carpeta ni vuelve a escribir), `hebra_trash_folder` y `hebra_restore_folder` (D29, `idempotentHint: true`: reversibles, y repetirlas no vuelve a escribir) y `hebra_add_attachment` (`idempotentHint: true` por su `operationId`); `hebra_replace_in_notes` (D14: simular no escribe ninguna nota, aplicar con el mismo `operationId` no repite nada y deshacer otra vez no cambia nada más); `hebra_create_file`, `hebra_rename_file`, `hebra_move_file` y `hebra_duplicate_file` (D17, `idempotentHint: true` por su `operationId`; renombrar al nombre que tiene o mover a la carpeta donde está no escribe, y ninguna destruye contenido: renombrar y mover se deshacen con otra llamada, y crear o duplicar dejan un fichero nuevo que se manda a la papelera con `hebra_trash_file`).
- **Escritura destructiva** (`destructiveHint: true`, `idempotentHint: true`; revisión de D15, decisión de la sesión principal): `hebra_replace_file_text` sobrescribe un fichero entero que Hebra no versiona, y la vuelta atrás solo vive 7 días en una tabla local de este dispositivo; repetirla con el mismo `operationId` no vuelve a escribir, y un contenido que el fichero ya tiene responde `already`. `hebra_edit_sheet` (D28, H-177) también lo es: sobrescribe celdas, y repetirla con el mismo `operationId` no vuelve a aplicar el lote. Cuando se registre `hebra_edit_presentation` (D28), lo será igual (`destructiveHint: true`, `idempotentHint: true`).
- **Importar un Office** (D27): `hebra_import_office`, no destructiva e idempotente por su `operationId`. `convert-only` manda el original a la papelera, que se saca de allí con `hebra_restore_file` o desde Hebra.
- **Crear una hoja de cálculo** (D28, H-177): `hebra_create_sheet`, no destructiva e idempotente (`destructiveHint: false`, `idempotentHint: true`): solo crea un `.ods` nuevo, y repetirla con el mismo `operationId` devuelve el mismo fichero (`already`).
- **Escritura con consecuencias** (`destructiveHint: false`, `idempotentHint: false`): `hebra_create_note` y `hebra_append_to_note` (las escrituras iniciales, no idempotentes sin `operationId`; `hebra_append_to_note` lo admite opcional desde el 10 oct 2026 y `hebra_create_note` desde el 20 dic 2026 (MCP-01), así que la anotación sigue siendo la del caso sin él).
- Todas `openWorldHint: false`.

Paginación, campos y capacidades (30 sep 2026, «Recursos y escala»):
- **Paginación común** (`src/server/pagination.ts`): `hebra_search`, `hebra_grep` (D13), `hebra_list_notes`, `hebra_links`,
  `hebra_list_tags`, `hebra_list_folders`, `hebra_list_trash`, `hebra_list_files`, `hebra_list_versions`, `hebra_list_attachments` y `hebra_note_outline` (D11) aceptan `limit` y `cursor` y devuelven `nextCursor`, que es
  `null` al final. Los valores por defecto son búsqueda 20, `hebra_grep` 20, notas 50, papelera 50, ficheros sueltos 50, versiones 50, esquema de una nota 200, adjuntos todo si no hay `limit`; etiquetas, carpetas y
  enlaces, todo si no hay `limit`. El cursor es opaco y lleva un prefijo por herramienta: el de una
  no vale en otra (`invalid_input`). En las listas de notas es la clave del último resultado
  devuelto (reanuda exactamente tras él); en etiquetas y carpetas, la clave del último elemento; en versiones, el id de la última versión devuelta, y en adjuntos, su `attachmentId`. Si ese elemento ya no está, el cursor da `invalid_input`. En `hebra_note_outline` (D11) lleva la `revision` de la nota y la posición de la página siguiente: si la nota cambió entre dos páginas, `invalid_input`. En `hebra_grep` (D13) es la posición por la que seguir, `[id, línea]` (la línea de esa nota por la que empezar, o 0 si ya está entera), siempre de una nota visible ya mirada; no exige que esa nota siga ahí (sigue por las de id mayor).
  En `hebra_list_notes` se sigue aceptando el cursor sin envolver de versiones anteriores.
  En `hebra_replace_in_notes` (D14) hay dos: `nextCursor` (`rp1`, `[planId, id]`, la última nota
  devuelta: §6.3) da la página siguiente del MISMO plan con
  `mode: "preview"` (con un cursor de otro plan, `invalid_input`), y `continueAfter` (`rc1`,
  `[id, desde]`) sigue el ámbito en OTRA simulación (`after`), siempre desde el id de una nota
  visible ya mirada.
- **Cursores de las propiedades** (D23): `hebra_list_properties` e `hebra_query_properties` también
  paginan con `limit`, `cursor` y `nextCursor` (propiedades 100 por defecto, consulta 50). El de
  `hebra_list_properties` (`pk1` de las claves, `pv1` de los valores) es la posición en la lista ya
  filtrada: un valor puede ser más largo que el tope de un cursor. El de `hebra_query_properties`
  (`pq1`) es la clave de orden de la última nota devuelta, con los primeros 128 puntos de código de
  su valor o su título y su id, y la página siguiente empieza en la primera que va después: listar
  por `estado: pendiente`, cambiar el estado de la última y pedir la siguiente funciona. Dos valores
  con esos 128 primeros iguales ordenan por id. Un cursor de un orden con clave no vale en uno por
  título, ni al revés (`invalid_input`). Tampoco vale si la clave ordenaba como número y ahora como
  texto, o al revés, porque un valor visible nuevo o cambiado cambió el modo entre dos páginas
  (`invalid_input`, hay que volver a empezar): seguir perdería filas. El modo sale solo de valores
  visibles, así que nada oculto puede provocar ese error.
- **Tope de una respuesta de propiedades** (D23): `hebra_list_properties` y `hebra_query_properties`
  cortan la página antes de 100 000 caracteres (`limits.listProperties.responseChars`,
  `limits.queryProperties.responseChars`), con `nextCursor`, y siempre llevan un elemento. Cuenta el
  tamaño serializado del elemento entero: en la consulta, el id, el título, la carpeta, las claves y
  los valores (solo los campos que pide `fields`). Un elemento más largo que el tope sale solo. Por
  eso una página puede traer menos que `limit` y seguir teniendo `nextCursor`.
- **Cursor de `hebra_list_files`** (D10): lleva la clave de orden del último fichero devuelto (para
  los vivos, los primeros 200 caracteres de su nombre en NFC y en minúsculas, y su id; para la papelera, la
  fecha en que entró y su id, los dos en descendente: borrar una carpeta manda todos sus ficheros
  con la misma fecha) y la página siguiente empieza en el primero que va después de esa
  clave. No exige que ese fichero siga en la lista: listar, mandar a la papelera el último de la
  página y pedir la siguiente funciona, que es el uso previsto. Un cursor de la lista de vivos no
  vale con `trashed: true`, ni al revés (`invalid_input`).
- **Las ocultas no se notan** (§6.3): una página se rellena hasta `limit` solo con notas visibles;
  `nextCursor` existe solo si hay otra nota VISIBLE detrás (se mira una por delante), así que ni el
  tamaño de la página ni la presencia del cursor dependen de cuántas notas privadas hay ni de dónde
  están. El cursor lleva la clave de una nota ya devuelta, nunca la de una oculta. Lo mismo vale
  para los ficheros sueltos de `hebra_list_files`. En `hebra_grep` (D13) también: la página llena
  mira una coincidencia más, y solo recorre notas visibles (§6.3).
- **`hebra_links`**: `limit` vale para `outgoing` y para `backlinks` a la vez y hay UN `cursor` para las
  dos listas; `nextCursor` existe si a alguna le queda algo, y la que ya terminó sale vacía en las
  páginas siguientes.
- **Filtros comunes**: `folder` (ruta), `subfolders` y `tag` se llaman y se comportan igual en
  `hebra_search`, `hebra_grep` (D13) y `hebra_list_notes` (`subfolders` es nuevo en la búsqueda). Una carpeta o etiqueta
  privada o inexistente da lista vacía en ambas. No hubo renombrados, así que no hay alias.
- **`fields?`** (`hebra_search`, `hebra_list_notes`, `hebra_query_properties`): cada elemento lleva `id` y solo los campos pedidos,
  en el orden de siempre; un nombre desconocido lo rechaza el esquema. Ausente, salida completa.
- **Capacidades**: el `initialize` lleva `instructions` fijas (qué hace el servidor, cómo paginar, cómo
  editar, qué no permite) y `hebra_status.capabilities` da `{server: {name, version}, tools, pagination,
  limits, notAllowed, privacyConfigured}`. `limits` recoge los máximos de `limit` por herramienta (`listNotes`, `listTags`, `listProperties`, `queryProperties` con sus topes de filtros y claves, `searchFilters` con los de `props` y `linksTo`, `listFolders`, `links`, `search`, `listTrash`, `listFiles`, `listOrganizations`, `listVersions`, `listAttachments`, `noteOutline`), `grep` (D13: `default` 20, `max` 100, `contextLines` 5, `patternChars` 1 000, `lineChars` 300, `timeBudgetMs` 2 000 y `responseChars` 100 000), `readNoteLines` (2 000, D13: líneas por lectura con `lines`), `replaceInNotes` (D14: `maxNotes` 200, `pageDefault` 50, `pageMax` 200, `replacementChars` 10 000, `planResultChars` 5 000 000, `previewChangesPerNote` 3, `responseChars` 100 000, `simulateTimeBudgetMs` 2 000, `applyTimeBudgetMs` y `undoTimeBudgetMs` 20 000, `applyWithinMs` una hora, `undoWithinMs` 7 días, `storedPlans` 20 y `storedPlanChars` 50 000 000), los tamaños de las escrituras (`noteBodyBytes` y `appendTextBytes`, con sus nombres deprecados `createNoteBodyChars` y `appendTextChars`, del mismo valor; también `folderNameChars` y `attachmentNameChars`, 255, y `addAttachmentBytes`, 5 MiB, D9), `attachmentBytes` (5 MiB) y `attachmentTextChars` (100 000), `writeProofTailChars` (200, D11: los caracteres finales de la prueba de lo guardado), `readFile` (D15: `bytes` 5 MiB y `textChars` 100 000), `replaceFileText` (D15: `bytes` 1 000 000 y `undoWithinMs` 7 días), `createFile` (D17: `bytes` 1 000 000, `nameChars` 255 y `extensions`, las que se pueden crear), `duplicateFile` (D17: `bytes` 5 MiB), `jdNewId` (D18: `applyWithinMs` una hora y `storedPlans` 50), `jdAudit` (D18: `default` 200, `max` 500) y `jdMove` (D19: `applyWithinMs` una hora y `undoWithinMs` 7 días); `notAllowed` lista lo que no hace (purgar o vaciar la
  papelera, purgar carpetas, `folder_purge` (desde D29; antes `folder_delete`, cuando tampoco se
  mandaban a la papelera), y moverlas salvo con `hebra_jd_move`,
  `folder_move_outside_jd_move`, desde D19, antes `folder_move_or_delete`; cambiar o
  borrar adjuntos, y purgar un fichero suelto:
  `file_purge`, D10 ampliada por D15 y D17; antes de D17, `file_purge_create_rename_move`);
  `privacyConfigured` es solo un booleano: ni nombres de carpetas o etiquetas privadas ni contenido.

Un ID nuevo del JDex (D18, 19 oct 2026; `src/store/jd-new-id.ts`, `src/store/jd-port.ts`):
- **El puerto del motor**, construido por turno sobre el almacén de ese turno y con el filtro de
  privados de quien pide recalculado en cada llamada: `parentId: null` del motor es la raíz de
  Hebra en los dos sentidos; `listFolders`, `listNotes` y `readNote` solo dan lo visible
  (`readNote` de una nota que no se ve, `{body: null}`: el motor la salta como plantilla y usa
  la de serie); `ensureFolder` es el plan de `src/store/folders.ts` (`planCreateFolder`), con
  una hermana visible homónima devuelta como `created: false` y un rechazo lanzado sin
  escribir; `ensureNote` devuelve una nota visible de la carpeta con ese título exacto (NFC) o
  la crea como `hebra_create_note` (`noteCreate` + `noteSave` en el mismo turno), con el
  cuerpo pasado por `bodyWithFrontmatterTitle` de Hebra para que derive ese título, y rechaza
  igual un cuerpo con una etiqueta privada (`not_found`) o con el prefijo de nota bloqueada
  (`invalid_input`). `applyPlan` no captura las excepciones del puerto (contrato con
  jdex-manager): llegan a la herramienta y se traducen.
- **Los planes** se guardan en el escritor, en una base propia, `jd-plans.sqlite`, junto a
  `library.sqlite` (nace en 0600, creada con `open(…, 'wx', 0o600)`; no viaja por sync; `unpair` la borra con el directorio de datos): en
  la misma base, la escritura del plan subía `data_version` de la biblioteca, que es parte de
  la época de privacidad de la puerta final (§6.3), y una simulación pedida desde un lector
  se repetía hasta agotar los intentos y responder `busy_retry`. Valen una hora (`plan_expired`), se borran a
  las 24 h y caben 50 (al pasar, cae el más antiguo); un plan es de una biblioteca y de la
  configuración de privados con que se simuló (`privacyFingerprint`; con otra,
  `plan_not_found`). La puerta borra el de una simulación que descarta.
- **Aplicar**, en UN turno del escritor: el registro `hebra_mcp_operations` con la huella
  `["jdNewId", planId]`; ya hecho, lo anotado con `replayed` si la nota y la carpeta que nombra
  siguen visibles (si no, `not_found`). Si no, el plan; la nota de la plantilla, si la hay,
  visible y con el `local_seq` de la simulación (si no, `plan_stale`); y `applyPlan` del motor, que relee,
  comprueba las precondiciones (`plan_stale`) y asegura cada escritura: un `apply` cortado a
  mitad (la nota creada, la carpeta no) se completa con el mismo `operationId` sin duplicar la
  nota. El registro se anota al terminar, con la nota como destino. La ronda de sync se pide si
  se creó algo, también si el turno se cortó después de crear.
- Pasa por el escritor único (op `jdNewId` de `writer.sock`; el plan nunca viaja, solo su id) y
  por la puerta final: la simulación es una lectura (se repite si cambia algo de la
  biblioteca) que declara las carpetas resueltas, la de la categoría y la nota de la
  plantilla; aplicar, una escritura que declara la nota y la carpeta del informe.

Mover a un ID del JDex (D19, 19 oct 2026; `src/store/jd-move.ts`, `src/store/jd-move-port.ts`):
- **El puerto de mover** es el de D18 más `listFiles` (los ficheros sueltos vivos y visibles
  de una carpeta visible), `hiddenInside` y los tres `move*`, sobre el almacén de UN turno y
  con el filtro de quien pide recalculado en cada llamada. `expected` se compara dentro del
  turno; si no casa, o el destino no existe o no se ve, `{ok: false}`.
  - **Nota**: se mueve con `noteMoveIfUnchanged` (guarda de revisión y de carpeta; excluye las
    bloqueadas) y se renombra editando su `title:` con `bodyWithFrontmatterTitle`, decidido
    antes de mover para no dejarla a medias.
  - **Fichero**: el motor de Hebra no tiene guarda; se comprueba en el turno (vivo, visible,
    en `expected`), y un homónimo VISIBLE que aparezca en el destino da `{ok: false}`. Conserva
    la extensión (como D17) y no puede quedar oculto por la regla (b) de D10 ni la de las
    bloqueadas de D16 (`destination_unavailable`).
  - **Carpeta**: `folderMoveIfUnchanged` y `folderRenameIfUnchanged`; si el nombre viejo está
    libre en el destino, primero se mueve y luego se renombra, y si no, al revés, todo en el
    mismo turno. Solo se rechaza por la configuración, con la regla de `planRenameFolder`
    (D9): una ruta privada configurada por debajo de su ruta (o la suya), su ruta nueva
    privada o una descendiente que caería en una, y un homónimo OCULTO en el destino. Al
    simular es `folder_unavailable`, antes de llegar al motor; al aplicar, `plan_stale` (como
    cualquier otro cambio desde la simulación: de la configuración, o de la biblioteca, por
    ejemplo la pieza movida, un homónimo nuevo o una carpeta del plan que ya no está); al
    deshacer, `refused`. Un homónimo visible lo mira el motor
    (`destination_taken`). `hiddenInside` del puerto NO mira el contenido: responde esa misma
    regla, así que el `folder_has_hidden` del motor no sale nunca.
  - Las carpetas que crea el plan (la del ID y la subcarpeta) van por el `ensureFolder` de
    D18, con su `folder_unavailable`.
  - Al simular se hacen las mismas comprobaciones sin escribir (`preflight`), para que un
    rechazo no deje carpetas creadas a medio aplicar.
- **Lo que se mueve** lo localiza el servidor con el filtro de quien pide (la carpeta de una
  nota o un fichero no la elige el agente): uno oculto, de la papelera o inexistente es
  `source_not_found`.
- **Aplicar y deshacer**, cada uno en UN turno del escritor, con el registro
  `hebra_mcp_operations` (huella `["jdMove", modo, planId]`, la pieza como destino) y su
  `replayed` si lo que nombra sigue visible. Aplicar marca el plan como aplicado; desde ahí se
  guarda 7 días (`JD_MOVE_UNDO_RETENTION_MS`) y no cuenta para el tope de 50 sin aplicar. Un
  plan aplicado solo se repite con el MISMO `operationId` (lo sirve el registro; el registro se
  abre en `started` tras mover y ANTES de marcar el plan; un reintento que lo encuentra en
  `started` NO vuelve a llamar al motor en un `apply` (podría mover otra vez algo que se deshizo
  después): marca el plan si faltaba, cierra el registro y responde lo movido como `alreadyDone`,
  sin `created`/`existing`/`moved`, que se perdieron con el proceso. Un `undo` en `started` SÍ repite
  el motor, que es idempotente y vuelve a saltar lo movido después (`not_where_left`), MCR-04); con otro, también tras
  deshacerlo, `plan_expired`. `hiddenOperationTarget` y la puerta final conocen
  las carpetas, así que el `operationId` de un movimiento de carpeta reutilizado en otra
  escritura da `operation_id_reused`, como el de una nota o un fichero.
  Deshacer solo vale para un plan aplicado y con la misma configuración de privados con que
  se simuló. La ronda de sync se pide si se movió o se creó algo, también si el turno se
  cortó a mitad.
- Pasa por el escritor único (op `jdMove` de `writer.sock`; el plan nunca viaja) y por la
  puerta final: simular es una lectura que declara la pieza, sus carpetas y el JDex; aplicar
  y deshacer, escrituras que declaran las piezas y las carpetas del informe.

Detalle de las escrituras (D2):
- **Escrituras que no escriben nada** (edición sin cambios, reintento con el mismo `operationId`, organización a un estado que la nota ya tiene, mandar a la papelera un fichero suelto que ya está en ella o sacar uno que ya está vivo) no piden ni esperan ronda de sync, y responden `sync` según la fila: `not_linked` sin sync; `uploaded` si la nota no está sucia; `pending` si lo está (la sube la siguiente ronda periódica). Organizar a un estado que la nota ya tiene no la marca sucia ni sube su `local_seq`, y lo mismo un fichero suelto.
- `hebra_create_note` usa `noteCreate(folderId)` y después `noteSave` con los derivados de
  `deriveNote(body)` (`types.ts:445-447`, `NoteSaveInput` en `types.ts:104`). El cuerpo tiene un
  límite de 100 000 caracteres.
- `hebra_append_to_note`:
  1. Lee la nota (`noteRead`).
  2. Construye `body + "\n\n" + text`.
  3. Guarda con `noteSave` pasando `expectedLocalSeq` y `baseBodySha256` de lo leído.
  4. Lanza una ronda de sync.

  Si el almacén responde `redirected`, o la ronda produce `sync.conflict_copy` para esa nota, la
  salida es `conflict_copy` con el id de la copia. En Hebra no existe una operación de «añadir al
  final»: se construye así y nunca toca otro campo.

  **Con `operationId`** (10 oct 2026, ampliación de D2 y D11 por delegación de David): la
  idempotencia de `hebra_edit_note`, en el mismo registro `hebra_mcp_operations` y en el mismo
  turno, con huella propia (`appendToNote`, `id`, `text`, `heading`, `headingOccurrence`: un
  `operationId` de una edición o de un adjunto da `operation_id_reused`, y el mismo texto en otro
  apartado es otra petición). `started` con el SHA-256 del cuerpo resultante → `noteSave` →
  `done` con la respuesta entera (prueba de lo guardado incluida). El reintento: `done`, la
  respuesta anotada con `replayed: true`, sin escribir ni pedir ronda; `started` con el cuerpo
  actual igual al resultante, se dio por guardado (se cierra el registro; `revision` y
  `totalChars` del cuerpo actual, sin `appended`); `started` con otro cuerpo, se añade (murió
  antes de guardar). Una copia de conflicto que llega con la ronda de después queda anotada
  (`recordEditConflict`), como en una edición. **Límites**: los de la edición (24 h, un registro
  por directorio de datos); además, si murió tras guardar y antes de cerrar el registro y otra
  escritura o el sync cambió la nota antes del reintento, el SHA-256 ya no casa y el texto se
  añade otra vez (la ventana es la de dos sentencias del mismo turno). Si el apagado empieza
  mientras la escritura espera su ronda, la respuesta sale sin esperarla (§12.1) y una copia de
  conflicto de esa ronda no llega a la respuesta ni al registro. Un lector de esta versión que
  reenvía a un escritor anterior (§8) no puede contar con la idempotencia: ese escritor ignora
  `operationId`; lo guarda igual y el lector lo registra (`forward.operation_id_ignored`), pero
  un reintento lo duplicaría. Sin `operationId`, todo como antes: cada llamada añade.
- **Notas por apartados** (D11, 9 oct 2026): el analizador (`src/store/sections.ts`, código propio, sin importar el de Hebra) trabaja con offsets sobre el cuerpo y nunca lo reserializa.
  - **Apartado**: una línea ATX (`^ {0,3}(#{1,6})(?:[ \t]+(.*)|[ \t]*)$`, título sin los `#` de cierre) y todo hasta el siguiente encabezado de nivel igual o menor, o el final. No cuentan como encabezado las líneas del frontmatter inicial (`---` … `---` al principio) ni las de un bloque de código cercado (``` o ~~~; un cercado sin cerrar llega al final). Se peca de detectar cercados de más y nunca de menos (un encabezado real no visto da `heading_not_found`, que es seguro; uno falso escribiría donde no es): la apertura es una línea que, tras quitar del principio cualquier combinación de espacios, tabuladores, marcadores de cita `>` y marcadores de lista (`-`, `+`, `*`, `1.`, `1)`, con su espacio), empieza por tres o más acentos graves o virgulillas (un cercado de acentos graves no admite acentos graves en su información); el cierre es una línea que, tras quitar espacios, tabuladores y `>`, es solo el mismo carácter repetido al menos tantas veces como la apertura, más espacios finales, sin tope de indentación. Un `#` sin espacio es una etiqueta, no un encabezado. Los encabezados Setext **no** cuentan (límite deliberado). Terminadores `\n` y `\r\n`. Tamaños y posiciones en unidades UTF-16.
  - **Selección**: el título se compara como `normalizedHeading` de Hebra (NFKC, recortado, espacios y tabuladores colapsados, minúsculas). `headingOccurrence` es la posición 1-based entre los encabezados con el mismo título normalizado, en orden de documento y sea cual sea su nivel. Sin `headingOccurrence`: 0 coincidencias, `heading_not_found`; más de una, `ambiguous_heading` con `candidates: [{heading, level, line, occurrence}]` (como mucho 50). El `heading` de un candidato se corta a 200 caracteres (sin partir un par suplente y sin puntos suspensivos), igual que `appended.heading`, porque ambos cruzan `writer.sock`; `section.heading` de la lectura y `sections[].heading` del esquema no se cortan. `tail` no empieza a mitad de un par suplente. Con él, la n-ésima, o `heading_not_found`.
  - **Lectura** (`hebra_read_note` con `heading`, `hebra_note_outline`): sobre el cuerpo leído; una nota bloqueada da `note_locked`; una oculta, en la papelera o inexistente, `not_found`, también con `heading`. `chars` del esquema es el tamaño que devuelve la lectura de ese apartado.
  - **Escritura** (`hebra_append_to_note` con `heading`): el apartado se resuelve EN EL ESCRITOR, dentro del turno, sobre el cuerpo de ese momento y después de las comprobaciones de visibilidad y de bloqueo; `heading_not_found` y `ambiguous_heading` salen de ahí sin escribir y cruzan `writer.sock` con sus `candidates`. El texto se inserta justo antes del siguiente encabezado de nivel igual o menor (o al final): una línea en blanco exacta entre el último contenido no en blanco del apartado y el texto, y al menos una entre el texto y el encabezado siguiente; el resto del cuerpo no cambia ni un byte (los blancos de más que había al final del apartado quedan detrás del texto), y en el último apartado se conserva el final que tuviera la nota. El terminador de línea que se escribe es el de la nota. Sin `heading`, el cuerpo resultante es el de siempre (`body + "\n\n" + text`). Límite conocido: si el apartado termina dentro de un cercado sin cerrar, el texto cae dentro de ese cercado, igual que al añadir al final de la nota.
  - **Prueba de lo guardado**: tras `noteSave`, y en el mismo turno, se vuelve a leer la nota con `noteRead` y `tail`, `totalChars` y `revision` salen de esa lectura, no de la entrada. La prueba de `hebra_edit_note` ubica cada `replace` por las posiciones de `applyEdits`; si el reordenado de tareas movió líneas, si el `replace` sigue en su sitio se lee de ahí, si aparece una sola vez en el cuerpo guardado se lee de esa aparición y, si no, `{chars, moved: true}`. Los `applied` se guardan en el registro de idempotencia junto con `totalChars`; `isEditNoteSaved` sigue aceptando las entradas anteriores.
- **Búsqueda línea a línea** (`hebra_grep`, D13, 10 oct 2026; `src/server/tools/grep.ts`,
  `src/store/grep.ts`, `src/store/grep-sql.ts`, `src/store/regex-worker.ts`):
  - **Qué se mira**: las notas vivas (ni papelera ni lápida), visibles para el filtro de §6.3,
    sin bloquear (su cuerpo va cifrado) y de la carpeta y la etiqueta pedidas. Eso se decide
    con id, carpeta, etiquetas y la columna `locked`, sin leer ningún cuerpo; después solo se
    lee el cuerpo de esas, por lotes de 64, y en el MISMO turno (una transacción de lectura)
    se vuelve a comprobar cada una con su fila de ese momento: viva, sin bloquear y visible
    con el filtro rehecho (`PrivacyFilter.fromSnapshot`, como el escritor), con la carpeta
    efectiva y las etiquetas (`note_tags`) de la misma sentencia que el cuerpo. El árbol de
    carpetas se vuelve a pedir si cambió desde el lote anterior. Así, una nota que una
    ronda de sync oculta a mitad de una llamada no sale. Las copias de conflicto visibles salen, con `isConflictCopy`, como
    en `hebra_search`.
  - **Cómo casa**: el literal se escapa y se compila como la expresión regular, con la bandera
    `u` (y `i` sin distinguir mayúsculas: el plegado simple de Unicode; «canción» no casa con
    «cancion»). Línea a línea, con la convención de líneas de D11; nada casa a través de un
    salto de línea, y `^`/`$` son el principio y el final de la línea. Una entrada por línea,
    con la columna de la primera coincidencia.
  - **Orden y cursor**: por id de nota (comparado por unidades de código) y por línea; el
    cursor (`g1`) es `[id, línea]`, la posición por la que seguir (`[id, línea, 1]` si la
    expresión regular ya se interrumpió una vez en esa nota, abajo). La página llena mira una
    coincidencia más para no dar un `nextCursor` sin nada detrás. Lo que cambie entre dos
    páginas se ve en la siguiente: una nota editada puede repetir o saltarse líneas.
  - **Topes**: `limit`; el plazo de recorrido (2 s, desde el primer cuerpo leído; la primera
    nota de cada llamada se termina siempre, así que un cursor siempre avanza, salvo con una
    expresión regular que no termina ni esa, abajo), comprobado
    entre nota y nota (con una expresión regular, también a mitad de una); y 100 000 caracteres de respuesta (la primera coincidencia sale
    siempre). Al llegar a uno de los dos últimos, lo que haya, `cutoff` y el cursor de la
    primera nota sin recorrer (o de la línea siguiente a la última devuelta).
  - **Expresiones regulares** (riesgo «una expresión que cuelga el servidor» del audit): V8
    hace retroceso, así que una expresión de aspecto inocente (`(a+)+$`) puede tardar un
    tiempo exponencial. Se recorren en un `worker_thread` con 256 MiB, por lotes de notas y
    devolviendo cada nota al terminarla; al agotarse el plazo, `Worker.terminate()` lo mata
    en seco (medido: un milisegundo con `(a+)+$` sobre 40 `a` y un `!`) y el bucle de eventos
    del servidor no se bloquea en ningún momento. Lo mismo si el hilo falla (una excepción
    de la expresión, quedarse sin memoria). En los dos casos, lo encontrado hasta ahí vale y
    la nota que estaba recorriendo queda sin terminar: (1) si la llamada ya había terminado
    alguna nota, sale lo que haya con `cutoff: "time"` y un cursor EN esa nota, marcado como
    ya interrumpido (`[id, línea, 1]`); (2) si no había terminado ninguna y el cursor de
    entrada no la marcaba, `pattern_too_slow` con `nextCursor` en el error (el mismo cursor
    marcado), para reintentarla una vez; (3) si el cursor de entrada la marcaba y vuelve a
    interrumpirse sin avanzar, se SALTA: `matches` vacío, `cutoff: "time"`, `skipped: {id,
    fromLine}` (de esa nota, desde esa línea, no se sabe si casa) y un cursor que sigue en la
    nota siguiente. Así una nota catastrófica nunca bloquea las páginas de detrás, y saltarla
    siempre se dice. Un hilo por llamada (arrancarlo, unos 12 ms) que se
    cierra al terminar, y como mucho tres vivos a la vez en todo el proceso
    (`REGEX_WORKERS_MAX`): la cuarta llamada espera un hueco, y esa espera no cuenta para su
    plazo, que empieza con el hilo ya arrancado. El hilo y el hilo principal recorren las líneas con la misma función
    (`scanBody`, que el hilo recibe como código fuente). Un literal se recorre en el hilo
    principal: es lineal.
  - **Prefiltro de subcadena** (índice `notes_trigram` de Hebra, H5, §8): si el patrón tiene un
    trozo que toda coincidencia contiene (el literal entero; en una expresión regular, el
    trozo literal más largo fuera de grupos, clases y alternancias, `requiredLiteral`) de tres
    caracteres o más, `notes_trigram MATCH 'body : "…"'` da las candidatas y solo se leen esas.
    El índice no guarda texto: se comprueba siempre sobre el cuerpo. Es un superconjunto
    exacto porque: el índice guarda el texto visible del cuerpo plegado carácter a carácter
    (sin mayúsculas ni tildes), y a las candidatas se suman siempre las notas aún en la cola
    del índice (`notes_trigram_pending`) y las que tienen algo que el índice no guarda tal cual
    (un enlace con alias, `[[id:…]]`, `sha256:…`, `hebra://…`; eso sí lee su cuerpo, solo el
    de las que se miran); con `[`, `]`, `|` o `!` en el trozo, o con un carácter fuera de los
    tramos medidos (latín, griego, cirílico, puntuación y monedas, menos 28 que sin distinguir
    mayúsculas JavaScript iguala con otro y FTS5 no; `test/store/grep.test.ts` lo vuelve a medir
    contra SQLite), no se usa el índice. Sin el índice completo (relleno a medias, o un lector
    sobre una base sin él), se recorren todas. Esas reglas de lo que el índice no guarda tal
    cual son de la versión 1 del índice (`SUBSTRING_INDEX_VERSION` de Hebra), contrastadas
    con los vectores `cases/substring-index-text.json` del submódulo: el test recorre, para cada
    uno, toda subcadena de tres caracteres o más sin `[`, `]`, `|` ni `!` que no esté en el texto
    visible y comprueba que la nota sale como candidata. El índice solo se usa si la versión
    del submódulo y la marca de la base son EXACTAMENTE 1 (`GREP_AUDITED_SUBSTRING_INDEX_VERSION`);
    con otra, recorrido completo y, una vez por proceso, el evento `grep.substring_index`
    (`unaudited_version`, con las dos versiones).
  - **Medida** (`npm run perf:grep`, `test/perf/grep-20mb.perf.ts`, fuera de `npm test`; 10 oct
    2026, este Mac, Node 24.19, SQLite 3.53): biblioteca sintética de 4 064 notas y 20 976 723
    caracteres de cuerpo hecha con el motor (una de cada veinte en una carpeta privada), la peor
    de tres llamadas a `runGrep` por consulta, en dos pasadas seguidas. Con índice: 25-69 ms
    los literales y las expresiones con trozo literal, 63-85 ms las expresiones sin trozo
    literal (recorrido completo). Sin índice: 8-73 ms y 61-118 ms. En esta biblioteca casi
    todas las notas tienen un enlace con alias o un `hebra://`, así que el prefiltro apenas
    descarta y cuesta su consulta: es el peor caso para él, y aun así todo queda muy por
    debajo del segundo de la aceptación.
- **Sustitución en lote** (`hebra_replace_in_notes`, D14, 10 oct 2026; `src/store/replace.ts`,
  `src/store/replace-worker.ts`, `src/store/replace-plans.ts`, `src/store/replace-batch.ts`,
  `src/server/tools/replace-in-notes.ts`). Todo ocurre en el ESCRITOR: un lector lo reenvía
  entero por `writer.sock` (op `replaceInNotes`, §8) con su configuración de privados.
  - **Simular**: qué notas se miran y cómo casa, como `hebra_grep` (vivas, visibles, sin
    bloquear, del ámbito; prefiltro de subcadena; filtro rehecho en el turno de cada lote de
    lectura; en orden de id y desde `after`). Las expresiones regulares, en un hilo con
    plazo (`RegexReplaceWorker`, el mismo diseño que el del grep y el MISMO semáforo: como
    mucho `REGEX_WORKERS_MAX` hilos de expresiones a la vez entre los dos); un literal, en
    el hilo principal. Por nota, `replaceBodyLines` (línea a línea, con la convención de
    D11 y conservando los terminadores) y después `reorderToggledTasks`; entra en el plan
    si el resultado es distinto, no empieza por el prefijo de una bloqueada y no lleva una
    etiqueta privada ni descendiente. Cortes: `maxNotes` (mira una nota más que cambia,
    para no dar un `continueAfter` sin nada detrás), `size` (la suma de resultados llegaría
    a 5 000 000) y `time` (2 s desde el primer cuerpo leído, entre nota y nota o matando el
    hilo a mitad de una). Una nota en la que la expresión no termina en todo el plazo (la
    primera de la llamada) se salta y sale en `skipped` con `too_slow`; si ya se había
    avanzado, el corte cae en ella y `continueAfter` (detrás de la última mirada entera,
    §6.3) la reintenta. Una cuyo resultado
    pasaría de 1 000 000 de caracteres, o del tope de una nota creciendo (`NOTE_BODY_MAX_BYTES`,
    §5, que el escritor no escribiría al aplicar), sale en `skipped` con `too_large`, y ese resultado
    nunca se construye entero: `replaceBodyLines` deja de construir en cuanto lo pasaría,
    también a mitad de una línea (cada sustitución suma lo que crece), en el hilo
    principal y en el de la expresión (que nunca devuelve un resultado enorme), antes de
    `reorderToggledTasks` y `deriveNote` (hallazgo M1 de la revisión: un «e» sustituido
    por 10 000 caracteres en una nota de 1 MB eran miles de millones). Un literal mira el
    plazo también dentro de la nota, cada 1 024 líneas, y una nota que no termina cuenta
    como interrumpida, igual que en el hilo. Después, en UN
    turno del escritor, cada nota se vuelve a comprobar con su fila de ese momento (viva,
    visible, sin bloquear y con el cuerpo simulado) y el plan se guarda entero en una
    transacción, con un `planId` aleatorio (UUID). La respuesta sale de lo guardado.
  - **Plan** (`hebra_mcp_replace_plans` y `hebra_mcp_replace_plan_notes`, tablas propias de
    hebra-mcp en su propio fichero, `replace-plans.sqlite`, junto a `library.sqlite` (0600): no
    viajan por sync, no las toca `libraryReset` y `unpair` las borra con el directorio de
    datos. Van aparte porque la escritura de un plan en `library.sqlite` subía `data_version`,
    parte de la época de privacidad de la puerta final (§6.3), y una simulación pedida desde un
    lector descartaba su propia respuesta y devolvía un plan vacío. El escritor las pasa
    desde `library.sqlite` al abrir si una versión anterior las dejó allí, con la vuelta atrás
    de 7 días de lo ya aplicado; un lector solo las lee, en solo lectura, para saber si el plan
    que nombra un `operation_id_reused` sigue visible): biblioteca, huella de la configuración de privados (SHA-256 de las
    rutas y etiquetas ordenadas), fecha, `operationId` de la aplicación, tamaño de sus
    resultados y estado (`simulated`, `applying`, `applied`, `undoing`, `undone`,
    `expired`); por nota, en orden, el id, los SHA-256 base y resultante, el cuerpo
    resultante, las coincidencias, la vista previa y, al aplicar, el primer intento, el
    cuerpo base, el resultado con su prueba, si la copia de conflicto es de este plan, y
    el de deshacer. **Tope de lo guardado sin aplicar** (M2): 20 planes y 50 000 000 de
    caracteres de resultados; en el turno que guarda uno nuevo, caen los más antiguos sin
    aplicar hasta que quepa (nunca uno aplicado, `applying` o deshaciéndose: hacen falta
    para deshacer). **Purga** (M3): al empezar cada operación de plan, al pasar a escritor
    (en segundo plano) y en cada `checkWriter` (cada 30 s), un turno corto sin leer
    cuerpos: sin aplicar, se borran a las 24 h; aplicados, a los 7 días pierden notas y
    cuerpos y quedan como lápida `expired` (para responder `plan_expired`), que se borra 30
    días después.
  - **Aplicar**: primer turno: el `operationId` en el registro compartido (huella propia
    `replaceInNotes` + `planId`: el de otra escritura, `operation_id_reused`, y al revés), el
    plan de esta biblioteca y configuración (`plan_not_found`), dentro de su hora
    (`plan_expired`) y sin otro `operationId` ligado (`plan_already_applied`); queda
    `applying`. Reanudar un `applying` con el mismo `operationId` vale durante la hora
    desde que empezó a aplicarse (B2; después, `plan_expired`). Con el mismo `operationId` y
    el plan ya `applied`, el informe anotado con `replayed: true`, sin escribir; deshecho
    (`undoing` o `undone`), además `undone: true` y `complete: true` (B1). Después, cada nota
    sin resultado anotado, en orden y en SU turno: filtro de privados rehecho; si el cuerpo
    es el base, se guarda en el plan ANTES de escribir; se anota el primer intento;
    `replaceBodyInTurn` (§13.4) con el cuerpo resultante y
    `copy`: oculta, borrada o en la papelera (o un resultado ya con etiqueta privada),
    nada; bloqueada, nada; «ya estaba» (cuerpo = resultante), nada (y si la base ya estaba
    guardada por este plan, cuenta como `applied`: lo escribió el lote antes de un corte);
    base, instantánea forzada y guardado; cambió, copia de conflicto con el resultado, o la
    que ya hubiera igual; en un ESPACIO (D25), con el texto de la base simulada como `baseBody`,
    un cambio ajeno que encaja se combina en la misma nota (`merged`): se anota la prueba de lo
    guardado y, como base de la vuelta atrás, el cuerpo que tenía la nota justo antes (deshacer
    espera encontrar el SHA de lo combinado, y si cambió después, `changed`). Si no encaja,
    copia como arriba. La copia es de este plan (B5) si la acaba de crear, o si ya
    estaba pero apareció después de un intento anterior suyo (un corte entre crearla y
    anotarla) y ningún otro plan la tiene como suya; una que reutiliza de otro plan o de
    los ficheros de trabajo no es suya. El resultado y la prueba (leída de la fila en ese
    turno) se anotan en el plan en el mismo turno. Una aplicación a la vez por plan en el
    escritor. Al agotarse los 20 s, sale lo hecho con `complete: false`; con todo anotado,
    `applied` y `finish` en el registro. Una ronda al final si se escribió algo (§8). El
    informe sale de lo anotado y de un filtro recalculado: una nota que ya no es visible
    no sale, y lo pendiente que ya no es visible no cuenta para `complete` (B7).
  - **Corte (AC5)**: el cuerpo base se guarda antes de escribir y el resultado se anota
    después, en el mismo turno; si el proceso muere entre el guardado y la anotación, la
    nota no tiene resultado anotado y repetir la encuentra con el cuerpo resultante («ya
    estaba»): no escribe ni crea una copia. Límite: si en ese hueco otra escritura o el sync
    cambia la nota, repetir la toma por un choque y deja una copia (la ventana es la de dos
    sentencias del mismo turno, como en `hebra_edit_note`).
  - **Deshacer**: con la configuración de privados de quien lo pide, sea cual sea la del
    plan (M4), mientras se pueda resolver. Una vuelta atrás nueva olvida la anterior y deja
    el plan en `undoing`; cada nota con cuerpo base guardado, en su turno:
    `replaceBodyInTurn` con el base y `reject` sobre el SHA-256 resultante (sigue como la
    dejó el lote: instantánea y vuelta, `restored`; ya es el base, `already`; cambió,
    `changed` y no se toca; oculta para la configuración de ahora, ni se toca ni se nombra);
    cada copia de conflicto que CREÓ el lote, `trashConflictCopiesInTurn` (a la papelera si
    sigue igual; una que no es suya, `changed` sin tocarla). Plazo de 20 s por llamada, como
    `apply`: `complete: false`, lo que falta como `pending`, y repetir sigue por ahí (B3);
    con todo hecho, `undone`. El estado de sync mira lo que de verdad escribió: la nota
    restaurada y la copia mandada a la papelera (B4). Repetir una vez terminada no cambia
    nada más. Deshecho, aplicar con el mismo `operationId` devuelve lo anotado sin
    escribir. Pasados los 7 días, `plan_expired`.
  - Logs: `replace.batch` con el modo y números (notas de la respuesta, `complete`,
    `replayed`, `sync`); nunca el patrón, el reemplazo, títulos ni ids.
- `hebra_edit_note` (D2 ampliada, 28 sep 2026):
  - **Revisión**: `r1.` + base64url de `[library_id, id, local_seq, body_sha256]` de la fila leída.
    `updatedAt` no vale (mover o archivar no lo cambia). La edición se certifica contra la base que
    trae el agente, no contra la nota actual: el SHA-256 del cuerpo de la revisión tiene que ser el
    de ahora (si no, `revision_conflict` sin escribir) y `noteSave` recibe `expectedLocalSeq` y
    `baseBodySha256` de la revisión, más `baseBody` (D25: el cuerpo de ese turno, que es el que
    leyó el agente; solo cuenta en un espacio, donde un cambio ajeno que encaja da `merged`). Una revisión de otra nota o ilegible: `invalid_input`.
  - **Sustituciones**: cada `find` se busca en el cuerpo leído (no en el resultado de las
    anteriores) y tiene que aparecer exactamente una vez, contando solapes consigo mismo. Dos no
    pueden tocar el mismo tramo. Cualquier fallo rechaza todas, sin escribir.
  - **Tareas marcadas y desmarcadas** (David, 4 oct 2026: «el orden tiene que ser el mismo venga de
    donde venga el cambio»; desmarcar incluido por decisión del coordinador, por delegación suya):
    una tarea que las sustituciones pasan de `[ ]` a `[x]` sin tocar nada más de su línea baja al
    final de su lista con sus hijas, y una que pasan de `[x]` a `[ ]` sube detrás de la última
    pendiente (al principio si todas están hechas), como en el editor de Hebra, en el MISMO
    guardado (`reorderToggledTasks` de `node.ts`, la misma lectura de bloques que el editor). Varias
    en una edición se colocan una a una, de arriba abajo. Las que no cambian de estado o se movieron
    a propósito se quedan donde estén, y también las que cambian además el texto de su línea (se
    tratan como reescritas): para moverlas, primero la casilla y luego el texto, en dos ediciones. El MCP no tiene el ajuste por dispositivo de Hebra: mueve
    siempre (el defecto de Hebra).
  - Todo en un turno de la cola del almacén, por el escritor único (un lector la reenvía por
    `writer.sock`, op `editNote`): idempotencia, filtro de privados, nota bloqueada (`note_locked`),
    revisión, sustituciones, resultado sin etiqueta privada, guardado. Derivados completos de
    `deriveNote`.
  - **Idempotencia**: tabla propia `hebra_mcp_operations` en `library.sqlite` (no viaja por sync ni
    la toca `libraryReset`), en dos fases (`started` con el SHA-256 del cuerpo resultante → `noteSave`
    → `done` con el resultado). El mismo `operationId` con la misma petición devuelve lo mismo con
    `replayed: true`; con otra, `operation_id_reused`. Si el proceso muere entre guardar y cerrar el
    registro, el SHA-256 dice que se guardó y no se repite; si murió antes, se guarda. **Límites**:
    caduca a las 24 h (después, el reintento choca con su revisión, nunca duplica); cada directorio
    de datos tiene el suyo (el Mac y el conector remoto no comparten registro ni revisiones); `unpair`
    lo borra con el resto.
- **Organización de notas** (`hebra_move_note`, `hebra_set_favorite`, `hebra_set_archived`): por
  id, sobre `noteMove`, `noteSetFavorite` y `noteArchive`/`noteUnarchive` del motor (los reexporta
  `node.ts` de Hebra). Un turno de la cola, por el escritor único (op `organize`). Mover lleva la
  nota a una carpeta que ya existe; favorita y archivar son idempotentes. Una nota bloqueada se
  puede organizar (nada de esto toca su cuerpo).
- **Carpetas** (D9, 3 oct 2026; sustituye la opción A de David del 28 sep 2026, que las dejaba
  fuera porque sus errores revelaban carpetas privadas): `hebra_create_folder` y
  `hebra_rename_folder`, sobre `folderCreate`/`folderRename` del motor, en un turno de la cola del
  escritor único (ops `createFolder`/`renameFolder` de `writer.sock`), con la configuración de
  privados de quien pide. Mover carpetas (salvo a un ID, D19) y purgarlas siguen fuera: no hay
  herramienta, ni el socket acepta esas acciones, y llamar a `hebra_move_folder` da el error
  genérico del SDK de herramienta inexistente. Mandarlas a la papelera y sacarlas es D29 (abajo). Reglas, en este orden, en la herramienta y otra vez en el escritor:
  1. Nombre: lo recortado tiene entre 1 y 255 caracteres, sin `/`, caracteres de control,
     separadores de línea ni caracteres de formato invisibles (Unicode Cf: U+200B, U+202E…, con
     los que dos nombres que se ven iguales serían distintos); si no, `invalid_input` (lo que el
     motor rechace, `invalid_name`, también).
  2. Carpeta de partida visible (el padre al crear; la propia carpeta al renombrar, nunca la raíz):
     oculta o inexistente, `not_found`, igual que hoy al mover una nota. Al renombrar, además, si
     su propia ruta es privada o queda debajo de una, `folder_unavailable`, mirado en la
     configuración y no solo en el índice de carpetas ocultas (con el índice bien, una así ya es
     oculta y sale como `not_found`).
  3. **Desde la configuración, antes de mirar el motor**: si la ruta resultante (la del padre más el
     nombre, en minúsculas y sin espacios en los extremos, como la compara el filtro) es una carpeta
     privada configurada o queda debajo de una, `folder_unavailable`; al renombrar, también si la
     carpeta tiene debajo una carpeta privada (renombrarla cambiaría la ruta por la que se oculta) o
     si alguna descendiente quedaría en una ruta privada. La respuesta es la misma exista o no la
     carpeta privada y sea cual sea la causa.
  4. Hermanas con el mismo nombre (NFC, sin espacios en los extremos y en minúsculas,
     `folderNameKey` de Hebra): al crear, una VISIBLE se devuelve con `created: false` sin escribir;
     al renombrar, una VISIBLE (que no sea ella) da `folder_name_taken`. Si solo choca con una que
     no es visible, `folder_unavailable`; un `folder_name_taken` del motor que se escape de esta
     comprobación también sale como `folder_unavailable` (cerrado ante la duda).
  5. Renombrar al nombre exacto que ya tiene no escribe (`renamed: false`).
  `privacy_config_unresolved` va antes que todo, como en las demás escrituras: si fuera al revés, una
  configuración rota delataría qué rutas tiene configuradas.
- **Carpetas a la papelera y de vuelta** (D29, 28 nov 2026): `hebra_trash_folder` y
  `hebra_restore_folder`, sobre `folderTrash`/`folderRestore` del motor (`src/store/folder-trash.ts`),
  en un turno de la cola del escritor único (op `organizeFolder` de `writer.sock`, con
  `{action: "trashFolder" | "restoreFolder", id, privacy}`; un escritor anterior la rechaza y el
  lector responde `writer_outdated`), con la configuración de privados de quien pide. Reglas, en
  este orden, en la herramienta y otra vez en el escritor: 1) la raíz, `invalid_input`; 2) una
  carpeta viva oculta, una de la papelera que `restoreFolderOf` no deja ver, una lápida o un id
  desconocido, `not_found`; 3) desde la configuración, la de `hebra_rename_folder` y `hebra_jd_move`:
  su ruta (la original, si está en la papelera: los nombres de las antecesoras de la papelera hasta
  la primera viva) es privada o tiene una ruta privada configurada por debajo, `folder_unavailable`
  (mandarla se llevaría la carpeta privada y la configuración dejaría de resolver); 4) ya en el
  estado pedido, sin escribir. El motor manda con la carpeta todo lo vivo de su subárbol, también lo
  que el MCP no ve, y al sacarla devuelve solo lo que entró con esa marca: lo oculto sigue oculto.
  Las dos son mutaciones con la guarda de espacio (`assertSpaceUserWrite`). La respuesta de mandarla
  no declara la carpeta a la puerta final (ya no está viva; la protege la época de privacidad, como
  `hebra_list_trash` con `kind: "folders"`); la de sacarla declara la carpeta con su ruta de después.
- **Privacidad de las escrituras** (decisión 4): toda escritura (crear, añadir, editar, organizar,
  papelera, restaurar una versión, crear y renombrar carpetas, mandarlas a la papelera y sacarlas (D29), añadir un adjunto, mandar a la papelera o sacar un fichero suelto, sustituir en lote, D14, y reemplazar el texto de un fichero suelto, D15) lleva la configuración de privados de quien la pide (también
  la del lector por `writer.sock`, que la exige) y el escritor la aplica dentro del turno en que
  escribe y sobre el resultado: origen visible, destino visible, cuerpo resultante sin etiquetas
  privadas ni descendientes. Lo que no, `not_found`, igual que una nota o carpeta inexistente
  (§6.3 «Escrituras»): una nota con etiqueta privada ya no se crea ni se amplía (antes,
  `hidden: true`).
- **Estado de sync** (edición, organización, papelera, restaurar una versión, carpetas, añadir un
  adjunto y ficheros sueltos): se espera la
  ronda como mucho 10 s y `sync` dice `uploaded` (ronda `ok` y fila ya limpia; en un adjunto,
  además, el blob ya subido; en un fichero suelto, su fila de `files` y, si se reemplazó su texto (D15), también el blob nuevo), `pending` (guardado; sin ronda a tiempo o aún sucio),
  `error` (ronda con otro código: `syncError`, p. ej. `offline`, `revoked`) o `not_linked` (sin
  emparejar). Una copia de conflicto de la ronda para esa nota da `conflict_copy` con `copyId`, sin
  reintento automático.
- **Papelera** (`hebra_trash_note`, `hebra_restore_note`, `hebra_list_trash`; decisión 6 de D2,
  30 sep 2026): mandar y sacar son dos acciones más de `organize` (`trashNote`/`restoreNote`,
  sobre `noteTrash`/`noteRestore` del motor), por el mismo escritor, el mismo reenvío y la misma
  privacidad dentro del turno; las dos son idempotentes y se deshacen la una a la otra. Restaurar
  deja la nota en su carpeta si sigue viva y, si se borró, en la raíz (la carpeta efectiva de una
  lápida, igual que en Hebra). La lista sale de `notesPage({kind: 'trash'})`; se rellena hasta
  `limit` con notas visibles y mira una de más para que `nextCursor` no delate una cola de notas
  ocultas.
- **Ficheros sueltos** (`hebra_list_files`, `hebra_trash_file`, `hebra_restore_file`; D10, 9 oct
  2026): los recursos de la tabla `files` de Hebra, que tienen carpeta propia y no cuelgan de una
  nota (un `.base`, un PDF suelto). Purgarlos sigue fuera: no hay herramienta, ni el socket
  acepta esa acción. Leer su contenido y reemplazar el texto de uno entraron con D15 (abajo,
  «Leer y reemplazar el texto de un fichero suelto»), y crearlos, renombrarlos, moverlos y
  duplicarlos, con D17 (abajo, «Crear, renombrar, mover y duplicar un fichero suelto»).
  - **Lista**: sale de un índice propio en SQL (`filesIndex` del puerto: los ficheros que no son
    lápida, con el tamaño y el tipo de su fila de `blobs` si la hay, y qué notas los enlazan), no de
    `filesPage` ni `filesFindByName` del motor, cuyo aviso de que quedan más delataría una cola de
    ficheros ocultos. Se filtra y se ordena en memoria, y se pagina con el cursor de clave de orden
    de arriba. `folder` privado o inexistente da lista vacía en los dos casos, como en
    `hebra_list_notes`.
  - **Mandar y sacar**: `fileTrash`/`fileRestore` del motor, en un turno de la cola del escritor
    único (op `organizeFile` de `writer.sock`, acciones `trashFile`/`restoreFile`), con la
    configuración de privados de quien pide y el filtro rehecho dentro del turno. Son idempotentes
    por estado y no llevan `operationId`: uno que ya está en el estado pedido se devuelve tal cual,
    sin llamar al motor (que subiría su `local_seq` y lo dejaría sucio sin nada nuevo que subir) y
    sin ronda. El motor no toca el nombre, la fecha de modificación ni la carpeta del fichero.
  - **Restaurar**: a su carpeta si sigue viva y, si se borró, a la raíz, como las notas. La ruta de
    la salida sale de un filtro recalculado después de escribir; si para entonces el fichero no
    fuera visible, `not_found` en vez de enseñar una ruta privada, y si la configuración de
    privados ya no se pudiera aplicar (la ronda de después trajo el renombrado de una carpeta
    privada), `privacy_config_unresolved` en vez de una ruta sin filtrar. En los dos casos el
    fichero ya está restaurado y la escritura ya está registrada en el log (§6.3).
  - **Sync**: la ronda de después sube la fila de `files` como cualquier otro registro del motor,
    y `hebra_status.pendingUpload` ya cuenta los ficheros sucios. No hay `expectedRevision` (un
    fichero no tiene revisión local): un cambio a la vez en otro dispositivo lo resuelve la tabla
    de conflictos del sync de Hebra.
  - Logs: `file.organize` con el id (opaco), la acción y el estado de sync, emitido en cuanto el
    escritor responde y antes de recalcular nada. Nunca el nombre.
- **Leer y reemplazar el texto de un fichero suelto** (`hebra_read_file`,
  `hebra_replace_file_text`; D15, 10 oct 2026; `src/store/file-content.ts`,
  `src/store/file-writes.ts`, `src/store/file-previous.ts`, `src/store/file-sql.ts`,
  `src/server/tools/read-file.ts` y `replace-file-text.ts`).
  - **Qué fichero**: uno visible para el filtro de D10 y VIVO (uno de la papelera no se lee ni
    se reemplaza: `not_found`, como una nota de la papelera; se saca antes con
    `hebra_restore_file`). El filtro sale de `filesIndex`, que desde D15 trae también el
    SHA-256 de cada fichero (solo interno: `hebra_list_files` no lo enseña), así que el
    fichero, su visibilidad y el hash que se lee son del mismo turno.
  - **Tipos**: los de los adjuntos (decisión 7 de D2, `detectFileType`): firma de los primeros
    bytes para PNG, JPEG, GIF, WebP y PDF; texto si el almacén declara un tipo de texto (texto
    plano, Markdown, CSV, JSON o YAML, también `application/yaml` y `application/x-yaml`) o no
    declara ninguno (o `application/octet-stream`, lo que deja el importador de Hebra) y la
    extensión es de texto (`txt`, `text`, `md`, `markdown`, `csv`, `json`, `base`, `yaml`,
    `yml`), y los bytes son UTF-8 válido sin NUL. El YAML sale como `text/yaml`. Un JSON que no
    se puede leer como JSON, `text/plain`.
  - **Bytes al leer**: si no están en este dispositivo, los baja el escritor (op `fetchFile` de
    `writer.sock`, con el filtro de quien pide dentro del turno y `readBlob` del motor de sync,
    como un adjunto); la herramienta los lee del disco compartido. Después vuelve a comprobar
    el fichero con un filtro recalculado: si pasó a oculto, `not_found`; si cambió su hash
    entre medias, repite la lectura una vez (los bytes son los del hash comprobado, y un hash
    viejo podría ser ya el de un adjunto de una nota oculta) y, si vuelve a cambiar,
    `file_unavailable`.
  - **Reemplazar** (todo en UN turno del escritor; un lector lo reenvía por `writer.sock`, op
    `replaceFileText`): registro de idempotencia (`operation_id_reused`); filtro de D10 sobre
    el almacén del turno (`not_found`); reintento (`done`: lo anotado con `replayed: true`;
    `started` y el fichero ya tiene el contenido nuevo: se guardó antes de un corte y se
    cierra el registro); «ya estaba» (el fichero ya tiene ese contenido: `already`, sin
    escribir, sea cual sea la base); base (`file_changed` si el hash actual no es
    `expectedSha256`); el contenido actual tiene que estar aquí (si no, `file_unavailable`;
    el escritor intenta bajarlo antes del turno, solo si el fichero es visible y su hash es
    el esperado), ser texto (`file_type_not_allowed`) y no pasar de 1 000 000 bytes
    (`file_too_large`); el texto nuevo, con el tipo con que se lee hoy, tiene que seguir
    leyéndose como texto (`invalid_input` si empezaría como la firma de una imagen o un PDF);
    regla (b) sobre el contenido nuevo (si una nota oculta enlaza esos bytes por su SHA-256,
    `not_found`); se guarda el texto anterior y el registro pasa a `started`; `blobPut` del
    texto nuevo (con ese tipo) y `fileReplace(id, sha, expectedSha256)` del motor, que vuelve a
    comprobar la base en su transacción; la prueba de lo guardado se lee del almacén y se
    anota en el registro. Una ronda de sync después, esperada como mucho 10 s.
  - **Corte**: el texto anterior se guarda antes de escribir y el registro se cierra después,
    en el mismo turno. Si el proceso muere entre `fileReplace` y el cierre, el reintento
    encuentra el contenido nuevo y lo da por guardado; si muere antes, vuelve a escribir.
    Límite: si en ese hueco otro dispositivo cambia el fichero, el reintento responde
    `file_changed` (nunca escribe sobre lo ajeno).
  - **Volver atrás**: `hebra_mcp_file_previous` (tabla propia de `library.sqlite`, como
    `hebra_mcp_operations`: no viaja por sync ni la toca `libraryReset`) guarda por
    `operationId` el fichero, el hash y el TEXTO anterior (con su BOM), su tipo y el hash que
    escribió ese reemplazo (`next_sha256`, revisión M1), 7 días; como mucho 200 entradas y
    50 000 000 bytes (al guardar una que lo pasaría, caen las más antiguas, nunca la que se
    acaba de guardar; la descripción de la herramienta y `errores.md` dicen estos topes, porque una entrada recortada por ellos responde igual que una caducada: `invalid_input` sin escribir, MCP-03); se purga al empezar cada reemplazo. `undoOperationId` escribe ese texto
    como un reemplazo más (con su `expectedSha256`, su `operationId` y su propia entrada, así
    que también se deshace), solo si el fichero sigue con `next_sha256`: si alguien lo cambió
    después, `file_changed`, y lo de después no se pisa. `next_sha256` se guarda antes de
    `fileReplace`, con el hash del texto nuevo ya calculado: si el reemplazo no llega a
    escribirse, el fichero conserva el texto anterior y deshacer responde `already`. Una fila
    creada antes de la columna (564a6e3) queda sin él y no se puede deshacer.
- **Crear, renombrar, mover y duplicar un fichero suelto** (`hebra_create_file`,
  `hebra_rename_file`, `hebra_move_file`, `hebra_duplicate_file`; D17, 12 oct 2026;
  `src/store/file-verbs.ts`, `src/store/file-content.ts`, `src/store/file-sql.ts` y
  `src/server/tools/loose-files.ts`).
  - **Motor**: `blobPut` + `fileCreate(folderId, name, sha256)`, `fileRename(id, name)` y
    `fileMove(id, folderId)` de Hebra, solo dentro del turno del escritor (un lector lo
    reenvía por `writer.sock`, op `looseFileWrite`, con su configuración de privados). Duplicar
    es `fileCreate` con el SHA-256 del original: el blob es por contenido y se comparte. El
    motor no impide nombres repetidos en una carpeta: esa regla la pone el MCP.
  - **En UN turno**, en este orden: registro de idempotencia (`operation_id_reused`; `done`, lo
    anotado con `replayed: true` si el fichero y la carpeta que nombra siguen visibles, si no
    `not_found`); filtro de D10 sobre el almacén del turno (origen visible y vivo, carpeta de
    destino visible; si no, `not_found`); la extensión (renombrar y duplicar, `invalid_input`);
    al duplicar, el tamaño (`file_too_large`) y los bytes aquí (`file_unavailable`); «ya
    estaba» (renombrar al mismo nombre o mover a la misma carpeta, `already`, sin escribir ni
    ronda); el choque con un fichero VIVO y VISIBLE del destino (`file_exists` con su id;
    NFC y sin distinguir mayúsculas; uno de la papelera u oculto no cuenta); que el resultado
    no quede oculto (§6.3); la escritura del motor y la prueba de lo guardado (el SHA-256 de la
    fila y los bytes del blob, o lo que sabe su fila de `blobs` al renombrar o mover). Una
    ronda de sync después, esperada como mucho 10 s.
  - **Registro y corte**: renombrar y mover anotan `started` con el id del fichero antes de
    escribir; si el proceso muere entre la escritura y el cierre, el reintento encuentra el
    fichero ya con el nombre o la carpeta pedidos y lo da por guardado. Crear y duplicar no
    saben el id antes de `fileCreate` (lo pone el motor) y anotan `started` y `done` justo
    después, en el mismo turno; si el proceso muere entre medias, el reintento no duplica: el
    fichero ya está en esa carpeta con ese nombre y responde `file_exists` con su id.
  - **Sync**: la ronda de después sube la fila de `files` y, al crear, el blob nuevo; `sync`
    es `uploaded` cuando la fila ya no está sucia y, al crear o duplicar, el blob está en el
    relé. Un `.base` creado aquí sale en Bases de Hebra tras el sync (la app los encuentra por
    el sufijo).
  - Logs: `file.create`, `file.rename`, `file.move` y `file.duplicate` con el id (opaco), el
    resultado y el estado de sync. Nunca el nombre, la ruta, el texto ni los hashes.
  - **Renombrar arregla las notas** (D23, 5 nov 2026; `src/store/file-relink.ts`):
    `hebra_rename_file` usa `fileRenameAndRelink` del motor, que en una sola transacción cambia el
    nombre y reescribe las notas que lo incrustan. El cuerpo nuevo lo calcula el motor en el
    escritor (`renameFileEmbedInMarkdown`, el mismo escáner que deriva los enlaces), nunca lo manda
    el agente: la regla de D2 de que el agente no manda un cuerpo entero sigue en pie, como en D14.
    - **Qué reescribe**: solo el nombre de un `![[nombre]]` con ese nombre exacto (el alias o el
      tamaño de detrás del `|` se quedan), en las notas VIVAS que lo enlazan. Cada nota reescrita
      guarda antes su versión anterior en este dispositivo y queda sucia para el sync; `updated_at`
      no cambia, así que la lista no se reordena. Lo que no se toca: un `[[nombre]]`, una ruta
      escrita a mano (`![[carpeta/nombre]]`) y `![[sha256:…]]`, como en Hebra; las notas de la
      papelera, que el motor no mira y al sacarlas conservan el nombre anterior; y las bloqueadas,
      porque su cuerpo va cifrado.
    - **Concurrencia**: el motor exige la revisión de TODAS las notas que enlazan el fichero, las
      que se reescriben y las que no, y `file_stale` si alguna cambió: dentro del turno no puede
      pasar (la ronda de sync espera su turno), y si pasara, `file_changed` sin escribir. Si otro
      dispositivo editó a la vez una de esas notas, la ronda deja una copia de conflicto, como con
      cualquier edición (`sync.conflict_copy`), y la respuesta no lo dice. `sync` habla de la fila
      del fichero; la misma ronda sube las notas.
    - **Sin notas que arreglar**: `fileRename` a secas, como antes de D23.
    - **Homónimos**: un enlace por nombre resuelve al fichero vivo de menor id, en cualquier carpeta
      (`resolveLink` del motor). Si el nombre anterior resuelve a OTRO fichero visible, esas notas no
      incrustan este y no se tocan (`relinked: 0`). Si el nombre nuevo lo tiene otro fichero visible
      de otra carpeta y hay notas que arreglar, `file_exists` con su id: reescribirlas podría
      apuntarlas a ese. Sin notas que arreglar, como en D17, no choca.
    - **Tope**: como mucho `RELINKED_NOTES_MAX` (5 000) notas reescritas, porque sus ids acompañan a
      la respuesta para que la puerta final los juzgue. Con más, el escritor rechaza dentro del turno,
      sin escribir ni anotar nada en el registro (`too_many_linked_notes`).
    - **Privacidad**: §6.3, apartado Renombrar arregla las notas.
    - **Fallar cerrado**: un lector lo reenvía por la op `renameFileRelinking`. Un escritor anterior
      la rechaza sin escribir (`writer_outdated`) en vez de renombrar sin arreglarlas.
  - **BOM** (revisión M2): la lectura devuelve el texto sin el BOM, pero el hash es el de los
    bytes con él. Si el fichero empieza por EF BB BF y `text` no empieza por U+FEFF, el
    escritor le antepone el BOM antes de calcular el hash: devolver el texto leído deja los
    mismos bytes y responde `already`, y un CSV no pierde en silencio la marca del UTF-8. Para
    quitar el BOM a propósito no hay vía desde el MCP (se hace en Hebra).
  - Logs: `file.replace` con el id (opaco), `outcome`, el estado de sync y `replayed`. Nunca el
    nombre, el texto ni los hashes. La lectura solo deja el `tool.call` de siempre.
- **Cambios de estado de una nota** (D23, 5 nov 2026; `src/store/note-state.ts` y
  `src/server/tools/note-state.ts`), por la op `noteState` de `writer.sock`, en un turno del
  escritor, con el filtro de quien pide dentro del turno y la puerta final tras la ronda. Ninguno
  lleva `operationId`, como `hebra_set_archived`: son idempotentes por estado. Nada de esto purga.
  - **`hebra_set_hidden`**: `noteHide`/`noteUnhide` del motor. `hidden_at` viaja por sync como un
    metadato más (si cambia en los dos lados, gana mostrarla) y una copia de conflicto nace sin
    él. Se aplica también en un espacio compartido, donde vale para todos sus miembros: el motor y
    la app lo tratan como una escritura de contenido más, no como una preferencia personal. No es
    privacidad: la nota sigue en su carpeta, sus etiquetas, la búsqueda, los enlaces y el MCP
    (`hebra_list_notes` no la saca, §13.7), y `not_found` solo responde a la que oculta el filtro
    de D3. Mostrar solo quita la marca propia: si la oculta su carpeta, en la app sigue fuera.
  - **`hebra_clear_conflict`**: `noteClearConflict` del motor, que escribe sea o no una copia, así
    que el escritor corta antes: sobre otra nota, `cleared: false` sin escribir. Quitar la marca no
    cambia qué se ve (§6.3): el filtro no la mira.
  - **`expectedRevision`** en `hebra_move_note`, `hebra_trash_note` y `hebra_restore_note`: las
    versiones con guarda del motor (`noteMoveIfUnchanged`, `noteTrashIfUnchanged`,
    `noteRestoreRowIfUnchanged`). Sin él, por `organize`, igual que siempre. Compara el SHA-256 del
    cuerpo, como `hebra_edit_note`: favorita, carpeta o papelera suben `local_seq` sin cambiar el
    texto y no cuentan como cambio. La guarda del motor se pide con la fila del turno, como
    `src/store/jd-move-port.ts`. Orden: una de más de 1 024 caracteres (`invalid_input`, en la
    herramienta y antes de mirar ninguna nota: en un lector, el socket la rechazaría y parecería un
    `writer_outdated`; no va como `.max()` del esquema porque saldría como el error de validación del
    SDK, no como `invalid_input`); visibilidad (`not_found`); revisión ilegible o de otra nota
    (`invalid_input`); ya en el estado pedido, sin escribir aunque la revisión sea vieja (un
    reintento tras un corte no es un conflicto); bloqueada (`note_locked`: el motor no las mueve con
    guarda; sin `expectedRevision` se siguen pudiendo organizar); otro cuerpo u otra biblioteca
    (`revision_conflict`).
  - **Límite de `hebra_restore_note`**: una nota de la papelera no tiene de dónde sacar una revisión
    (`hebra_list_trash` no la da y `hebra_read_note` responde `not_found`). Sirve la que se leyó antes
    de mandarla a la papelera; sin ella, se saca sin comprobar.
  - **Fallar cerrado**: `noteState` es una op propia porque un escritor anterior, en `organize`,
    ignoraría `expectedRevision` y movería la nota sin guarda. Lo rechaza sin escribir
    (`writer_outdated`).
- **Versiones anteriores** (`hebra_list_versions`, `hebra_read_version`, `hebra_restore_version`;
  decisión 6 de D2): son las instantáneas **locales** del almacén de hebra-mcp (`note_versions` de
  Hebra: el cuerpo que sustituyó un guardado o un cambio bajado por el sync, una cada 5 minutos
  como mucho); no viajan por sync, así que no son las del Mac. No se devuelve `cause`
  (en un renombrado de etiquetas en lote nombra las etiquetas y podría nombrar una privada).
  Caducidad: las 5 versiones más recientes de cada nota no caducan nunca y las demás caducan a
  los 7 días. Las caducadas se retiran así: tras guardar una instantánea, solo las de esa nota;
  las de toda la biblioteca, una vez al arrancar el escritor (`SqliteLibraryEngine.open`); los
  lectores (`openReadOnly`) no purgan. Por eso, en un servidor que lleva días arrancado, una
  versión caducada de una nota que nadie edita se sigue listando hasta el siguiente arranque.
  El motor no tiene una operación de restaurar: como «Restaurar» en Hebra
  (`LibraryEditor.svelte`), es `noteVersionSnapshot` (instantánea ya del cuerpo actual, para
  que lo que había se pueda recuperar) + `noteSave` normal. Va por la vía de `hebra_edit_note`:
  un turno de la cola en el escritor (op `restoreVersion` de `writer.sock`), la base de
  `expectedRevision`, idempotencia en el mismo registro (con huella propia: un `operationId` de
  una edición no vale para restaurar) y la copia de conflicto de la ronda anotada para el
  reintento. En un espacio (D25), `noteSave` lleva `baseBody` (el cuerpo de ese turno) y un
  cambio ajeno que encaje da `merged` en lugar de la copia.
  - **En un espacio (D26, HS-5)**, las tres van al historial del espacio en el relé
    (`src/server/tools/space-versions.ts`), que ven todos los miembros: 30 días, ventanas de 5
    min a 1 día y las 10 últimas de cada nota siempre (§28.2 de Hebra). Privacidad igual que
    con las locales: la nota tiene que ser visible y una versión con etiqueta privada (o con el
    cuerpo de una nota bloqueada) no se lista, no se lee y no se restaura; con etiquetas
    privadas configuradas, listar descifra cada versión mirada para juzgarla (y una que no se
    puede descifrar no sale), y sin ellas no hace falta (el relé no guarda versiones de una
    nota bloqueada). El cursor `vs1.…` lleva el `before` del relé y la posición dentro de esa
    página, así que el tamaño de la página no depende de cuántas se ocultaron; una página del
    relé ya bajada se reutiliza mientras le queden entradas por mirar, y si se agotan las 12
    páginas por llamada sin llenarla, `nextCursor` sigue por donde se quedó (nunca `null`
    antes del final). `authors: true` baja y descifra TODAS las versiones de la nota: es la
    lectura cara, y tiene que caber en la reserva de la llamada (D22): con más de 500
    versiones o de 2 MiB de sobres (sumados del listado antes de leer ninguno), o con otra
    lectura de autores de la misma cuenta en curso, solo se lee la versión pedida, con
    `authorRuns: null`, `changedBy: null` y `authorsReason` (`too_large` o `busy`). Una nota
    bloqueada en local no pide nada al relé (`sourceReason: "locked"`). **Límites**: tras una
    rotación de clave el relé vuelve a numerar, y dos versiones de generaciones distintas
    pueden compartir `rev` (se prueba cada generación al descifrar); si la disponibilidad
    del relé cambia entre listar y leer sin `source`, la lectura toma la versión del otro
    origen con ese mismo número: por eso la respuesta dice siempre `source`, y la descripción
    pide pasarlo. Restaurar no corre ese riesgo: sin `source: "local"` explícito nunca usa una
    versión local (`history_unavailable`), y leer con `source: "server"` tampoco.
- **Añadir un adjunto** (`hebra_add_attachment`; D9, 3 oct 2026). Borrar y cambiar adjuntos siguen
  fuera.
  - La herramienta valida antes de tocar el almacén: `operationId`, el nombre, el base64 (estándar y
    estricto una vez quitados espacios y saltos de línea; si no, `invalid_input`), el tamaño
    decodificado (más de 5 MiB, `attachment_too_large` con `byteLength` y `maxBytes`, sin
    decodificar si la longitud ya lo dice) y el tipo, con la MISMA detección que la lectura (firma
    de PNG, JPEG, GIF, WebP o PDF; texto plano, Markdown, CSV o JSON en UTF-8 sin NUL si
    `mimeType` o la extensión del nombre lo declaran; si no, `attachment_type_not_allowed`). La
    nota tiene que ser visible y viva (`not_found`) y no estar bloqueada (`note_locked`).
  - El escritor lo repite todo en un turno de la cola (op `addAttachment` de `writer.sock`, con
    los bytes en base64): idempotencia en `hebra_mcp_operations` como `hebra_edit_note` (huella
    propia con el SHA-256 de los bytes, el nombre y el tipo; mismo `operationId` con la misma
    petición, `replayed: true` sin volver a escribir; con otra, `operation_id_reused`), filtro de
    privados, nota bloqueada, `blobPut(bytes, {mime})` del motor (el tipo detectado, no el
    declarado) y `noteSave` de `body + "\n\n" + ![[sha256:H|nombre]]` con `expectedLocalSeq` y
    `baseBodySha256` de lo leído, como `hebra_append_to_note`. Un `redirected` o una copia de
    conflicto de la ronda dan `conflict_copy` con `copyId` (anotada en el registro, como una
    edición). El blob se guarda antes que la nota: si el proceso muere entre los dos, el blob queda
    en el almacén local sin referencia y no se sube (el motor solo sube blobs referenciados por un
    registro vivo, `syncBlobsPending`); el reintento lo reutiliza.
  - **La referencia tiene que contar como adjunto**: el escritor lo comprueba con `deriveNote`
    (lo mismo que llena `note_blob_refs`). Si el cuerpo termina dentro de un bloque de código sin
    cerrar, el texto añadido sería código (la misma semántica que `hebra_append_to_note`, que no
    lo corrige): se cierra el bloque antes (`\n` + la primera marca que lo cierre, de tres a cinco
    acentos graves o virgulillas) y se vuelve a comprobar. Si ni así cuenta (otra construcción sin cerrar, como
    un comentario HTML `<!--`, se la traga), `invalid_input` sin guardar el blob.
  - **Reintento tras una caída**: con el registro a medias (`started`), se da por guardado si el
    cuerpo actual de la nota es el que se iba a guardar o si ya contiene esa referencia (otra
    escritura o el sync pudo cambiarla después); se cierra el registro y responde `replayed: true`
    sin volver a añadirla. En `started` no consta la copia de conflicto de un `redirected` dentro
    del turno (solo pasa con una lápida). **Límite**: el registro caduca a las 24 h; pasado ese
    plazo, un reintento con el mismo `operationId` es una petición nueva y, a diferencia de una
    edición (cuya revisión ya no casaría), puede duplicar la referencia (el blob es el mismo).
  - Sube al relé en la ronda de después, como cualquier adjunto de Hebra: `planBlobUploads` y
    `uploadBlobs` de `LibrarySyncEngine` (Blob V2, `HttpBlobRelayV2` del `SyncRunner`) suben en
    paralelo con el registro de la nota los blobs referenciados, presentes y sin subir.
- **Leer adjuntos** (`hebra_list_attachments`, `hebra_read_attachment`; decisión 7 de
  D2, 30 sep 2026, cuando entraron en solo lectura):
  - **Qué es un adjunto**: lo que la nota adjunta con `![[sha256:H|nombre]]` (`note_blob_refs` de
    Hebra, en el orden del cuerpo). Así quedan también los de Obsidian: el importador de Hebra
    reescribe sus enlaces a `sha256:` (`library/import.ts`). Los recursos sueltos (`files`,
    `![[plano.pdf]]` por nombre, con carpeta propia) no son adjuntos y estas dos herramientas no
    los devuelven. Desde D10 (9 oct 2026) tienen las suyas, que los listan y los mandan a la
    papelera, y desde D15 (10 oct 2026) su contenido se lee con `hebra_read_file`.
  - **Bytes**: si no están en el disco, los baja el **escritor** con `readBlob` del motor de sync
    (Blob V2: `getObject` del relé, descifrado, SHA-256 verificado y `blobPut` en su almacén de
    adjuntos, la única caché). Un lector se lo pide por `writer.sock` (op `fetchAttachment`,
    respuesta `{available}`, nunca los bytes) y los lee del disco compartido con su propio filtro.
    El sync de producción no llevaba transporte de blobs: desde este lote `SyncRunner` usa
    `HttpBlobRelayV2` sobre la misma conexión, como `LibraryApp.svelte` de Hebra. Sin sync, sin
    red o si el relé no lo tiene: `attachment_unavailable`.
  - **Tamaño**: 5 MiB descifrados. Si la fila de `blobs` lo sabe (un recurso recibido por sync la
    trae aunque los bytes sigan en el relé) se rechaza **antes** de bajar nada. Si no hay fila (un
    `sha256:` de otro dispositivo), no se puede saber antes: Blob V2 no guarda ni tamaño ni tipo
    (`library-ui/blob-attachments.ts:69-70` de Hebra) y `readBlob` baja el objeto entero
    (`getObject`, `sync-engine.ts:1035`), así que se rechaza después de bajarlo, que queda en la caché.
  - **Tipo**, por el contenido: firma de los primeros bytes para PNG, JPEG, GIF, WebP y PDF (manda
    sobre lo declarado y el nombre); texto plano, Markdown, CSV y JSON solo si el almacén declara
    ese tipo (o no declara ninguno y la extensión del nombre es de texto) **y** los bytes son UTF-8
    válido sin NUL. Un JSON ilegible pasa como `text/plain`. Lo demás, incluida una «imagen» cuyos
    bytes no lo son: `attachment_type_not_allowed`.
  - Una nota bloqueada da `note_locked` (sus adjuntos van cifrados con ella).
  - **Lectura de adjuntos de texto por tramos** (decisión 2b, 2 oct 2026): para texto plano, Markdown, CSV y JSON, `hebra_read_attachment` acepta `offset?` (carácter por el que empezar, def. 0) y `maxChars?` (1–100 000, def. 100 000). La respuesta lleva `totalChars`, `truncated` y `nextOffset` (`null` al final). Para leer el resto, repetir con `offset = nextOffset`. Imágenes y PDF no cambian: siempre íntegros, aunque `offset` y `maxChars` se validan igual (fuera de rango, `invalid_input`).
- No se exponen `notePurge`, `trashEmpty`, `trashCounts` (contaría las privadas),
  `noteVersionsPurgeExpired`, `folderMove`, `folderTrash`, `tagRename` ni ningún `file*` del motor
  salvo los dos de D10, `fileReplace` de D15 y `fileCreate`, `fileRename` y `fileMove` de D17 (la
  creación de `.ods` y `.odp` de D28 también usa `fileCreate`). `filePurge` sigue fuera, y también `filesPage` y las búsquedas de ficheros del motor: el servidor ni
  siquiera las importa en su capa de herramientas (`test/store/surface.node.test.ts`).
  `folderCreate`, `folderRename` y `blobPut` (D9) solo están en el turno de escritura del almacén
  (`NodeLibraryPort.writeExclusive`) y solo los llama `NoteWriter` (`src/store/writes.ts`); `blobPut`
  está además en la vista de sync, para que el motor guarde lo que baja. `fileTrash` y
  `fileRestore` (D10) están igual: solo en el turno de escritura y solo para `NoteWriter`.
  `fileReplace` (D15), también solo en el turno, y solo lo llama `src/store/file-writes.ts`, que
  además guarda ahí el blob del texto nuevo con `blobPut`. Ni el puerto de las herramientas ni
  la instancia tienen ninguno.
- Los nombres exactos de los métodos del almacén para búsqueda, etiquetas y enlaces se fijan en L0
  leyendo `sqlite-engine.ts` y `graph-store.ts` en el SHA fijado.

## 6. Modelo de seguridad

### 6.1 Secretos y datos locales

El dispositivo acumula tres secretos:

| Secreto | Qué da | Origen |
|---|---|---|
| Credencial de Lumbre (`credentialId`, `readToken`, `writeToken`) | Acceso al relé | Canje con `/api/integrations/hebra/exchange` |
| Código de recuperación de la biblioteca | Contiene la clave de biblioteca, que descifra **toda** la biblioteca | `device-link.ts:437-446`, recibido del dispositivo que aprueba |
| Identidad del dispositivo (`opaqueDeviceId` y claves) | Identifica al dispositivo ante el relé | Generada en el dispositivo |

- **Dónde viven los secretos**: en el llavero del SO, con el servicio `hebra-mcp`, mediante
  `@napi-rs/keyring` (Keychain en macOS, libsecret en Linux, Credential Manager en Windows). Nunca en
  ficheros de configuración, variables de entorno ni argumentos de proceso (`security -w` los
  mostraría en `ps`). Excepción: el contenedor remoto usa un fichero 0600, elegido de forma explícita
  (§12.3).
- **Datos locales**:
  - SQLite en `~/Library/Application Support/hebra-mcp/` en macOS, o en `$XDG_DATA_HOME/hebra-mcp/`
    en Linux.
  - Permisos: directorio 0700, ficheros 0600.
  - En claro en disco, igual que la SQLite de las apps de Hebra; la protección en reposo es la del
    disco (FileVault).
- **Plataformas de v1**: macOS. Linux se cubre si `@napi-rs/keyring` funciona en Fedora (se mide en
  L2). Windows queda fuera de v1.

### 6.2 Revocación

- **Desde Lumbre**: Integraciones > Hebra > revocar la conexión de hebra-mcp. El relé rechaza sus
  tokens y el proceso pasa a `revoked: true` y deja de sincronizar. Es el mecanismo que ya indica
  Hebra en `LibrarySettingsDeviceLinks.svelte:308`.
- **Agente desactivado en Ajustes de Hebra** (D24): el relé responde igual, 401/403, y Lumbre da
  401 `credential_revoked` al registrar la clave de agente; hebra-mcp no distingue las dos cosas.
  Mientras dure, `revoked: true` con `revokedReason` propio (`AGENT_REVOKED_REASON`), los espacios
  compartidos responden `space_access_denied` sin red ni caché, `hebra_list_spaces` no ofrece
  ninguno con `granted: true`, y la biblioteca personal se sigue sirviendo desde la SQLite local.
- **Reintento sin reiniciar** (D24, `src/sync/runner.ts`): el bucle de 30 s se para y el runner
  reintenta una ronda a 1 min, el doble en cada intento fallido, hasta un tope de 15 min. Una
  escritura durante la revocación no pide ronda al relé. Reactivar el agente devuelve la MISMA
  credencial: la primera ronda que va bien pone `revoked: false`, vuelve el bucle de 30 s, reabre
  el sync de los espacios, sube lo pendiente y emite `pairing.restored`. No hace falta reiniciar
  ni volver a emparejar. Antes de D24, el bucle se paraba hasta reiniciar el proceso.
- **Revocado o caducado no es desactivado** (27 nov 2026, tarea de Lumbre 48e8e6f6): el relé da el
  mismo 401 a un agente desactivado, a uno revocado y a una credencial caducada. Solo el primero
  vuelve al reactivarlo: Lumbre borra la fila de una credencial revocada (`revokeHebraCredential`,
  también la del tope de 20 instalaciones por cuenta) y `PUT /agents/{id}` solo reactiva una que
  sigue existiendo y sin caducar. Por eso `AGENT_REVOKED_REASON` (stdio) y
  `AGENT_REVOKED_REMOTE_REASON` (`serve-http`) dicen que se reactive primero y, si no aparece en
  Ajustes o sigue revocado, que se vuelva a emparejar (`hebra-mcp pair` en stdio, volver a
  conectar desde la aplicación en remoto) y se concedan otra vez los espacios.
- **Límite conocido**: revocar borra la credencial en Lumbre (`hebra-integration.ts:224-238`) y
  corta el relé, pero **no rota la clave de biblioteca** ni borra lo que el dispositivo ya descargó.
  `keyEpoch` está fijo a 1 en todo Hebra y la rotación está aplazada a una fase posterior
  (`docs/SPEC-HEBRA-COMO-BEAR.md:646-647`). Un hebra-mcp comprometido conserva la clave y la copia
  local. Es el mismo límite que cualquier dispositivo de Hebra hoy (R1).
- **En local**: `hebra-mcp unpair` borra los secretos del llavero y el directorio de datos.

### 6.3 Filtro de privados (D3)

- **Configuración**: `config.json` en el directorio de datos:
  `{ "privateFolders": ["Diario", "Salud/Médico"], "privateTags": ["privado", "diario"] }`.
- **Qué se oculta**: una nota queda oculta si está en una carpeta privada **o en cualquier
  subcarpeta**, o si tiene una etiqueta privada **o una descendiente** (`diario` oculta `diario/2026`).
  Una ruta privada oculta **todas** las carpetas vivas que la tienen: el sync puede traer
  hermanas homónimas (dos dispositivos crean la misma carpeta a la vez; el motor solo impide
  homónimas en local), que difieran en mayúsculas, en espacios de los extremos o en la forma
  NFC/NFD de una tilde (las rutas se comparan en minúsculas, recortadas y en NFC). Hasta la
  revisión de D9 (3 oct 2026) solo se ocultaba una de ellas, y las notas de las otras se veían.
  Además (D16, 11 oct 2026, audit de privacidad adversarial del 10 oct):
  - **Notas bloqueadas** (A1): una nota bloqueada no deriva etiquetas (su cuerpo va cifrado) y
    el MCP no puede leerlo para saber si llevaba una privada, así que, **mientras haya alguna
    etiqueta privada configurada, toda nota bloqueada está oculta**, viva o en la papelera.
    Antes, bloquear en Hebra una nota con `#secreto` la destapaba con su título y la pista de
    la contraseña (van en claro en la cabecera del envoltorio). Sin etiquetas privadas, una
    bloqueada visible sigue saliendo y responde `note_locked` donde haría falta su cuerpo.
  - **Una nota viva en una carpeta borrada** (A2): si la carpeta GUARDADA de una nota viva no
    está viva (Hebra la sacó de la papelera después de borrar su carpeta, y el motor la enseña
    en la raíz; o la carpeta aún no ha llegado por sync), se sube por las lápidas con la
    regla de la papelera (abajo): oculta si llega a una carpeta privada, si alguna ruta
    intermedia es privada o si la subida no resuelve (fila que falta, sin nombre o en ciclo).
    Coste asumido: una nota cuya carpeta todavía no ha llegado no se ve hasta que llegue.
  - **Una carpeta efectiva que el filtro no conoce** (B2 de la revisión del candidato de memoria,
    6 nov 2026) oculta la nota, en JS (`isHiddenNote`) y en SQL (`src/store/visible-sql.ts`), y
    eso incluye una nota viva dentro de una subcarpeta que está en la papelera (un estado que
    puede dejar el sync), porque esa carpeta no sale en `foldersList`
    (`test/privacy/lazy-fail-closed.test.ts`).
  - **Memoria de las rutas privadas** (A3): `privateFolders` son rutas, y una ruta se resuelve a
    carpetas con el almacén de cada momento; mover la carpeta privada dentro de otra y crear
    una nueva con su nombre destapaba la vieja. hebra-mcp recuerda a qué carpetas resolvió
    cada ruta configurada y oculta siempre la **unión** de esas y las de ahora (con sus
    subárboles, y también como lápidas al subir por ellas). La memoria vive en una tabla propia
    de `library.sqlite`, `hebra_mcp_private_folders` (ruta, id de carpeta, cuándo se vio):
    sobrevive a un reinicio, no viaja por sync y va ligada a la biblioteca cuyos ids nombra. La
    escribe solo el escritor; un lector la lee y guarda en su proceso lo que no puede escribir.
    Se anota en cada llamada de herramienta, al abrir los ficheros de trabajo y, en el
    escritor, antes de cada ronda de sync, por donde llegan las carpetas movidas: así una ronda
    que trae la carpeta movida y la nueva encuentra anotada la de antes aunque nadie haya
    llamado a nada entre medias. Una ruta que deja de estar configurada se olvida (sus filas se
    borran al anotar), y volver a configurarla oculta solo lo que nombre entonces. Viaja con la
    configuración hasta el escritor (`knownPrivateFolderIds`) y no cuenta para la huella de un
    plan de `hebra_replace_in_notes`. Límite: una ruta que nunca se resolvió con hebra-mcp en
    marcha (configurada con el proceso parado, y movida antes de la primera ronda) no tiene
    nada que recordar.
- **Qué carga el filtro de cada llamada** (pieza A3 del plan de memoria, 6 nov 2026): el filtro
  se rehace en cada llamada y nunca se guarda entre llamadas, pero cargar en él la visibilidad
  de TODAS las notas vivas no es barato: a 30 000 notas son unos 40-50 MiB de JS y 0,2 s por
  llamada, aunque la herramienta solo toque una nota (medido). Así que `PrivacyFilter.build`
  solo lee lo que no crece con las notas (el árbol de carpetas; las etiquetas privadas y las
  carpetas recordadas vienen con la configuración) y las notas se cargan a petición, en el
  índice de esa llamada: `ensure(ids)` lee solo las de `ids` que falten
  (`notesVisibilityIndexFor`, una consulta) y `ensureAll()` la biblioteca entera. **Falla
  cerrando**: una nota por la que se pregunta sin haberla cargado se trata como oculta, nunca
  como visible, y deja rastro en un contador que comprueban los tests; `visibleNotes` y
  `hasHiddenLockedNote`, que recorren la biblioteca, sin `ensureAll` no cuentan lo no cargado y
  dan «hay una bloqueada oculta», respectivamente. Cada herramienta declara su carga al
  registrarse (`privacyLoad`, `src/server/register-tools.ts`), y desde A9b (6 nov 2026) **todas
  cargan solo sus notas** (`'lazy'`): piden con `ensure` las que decide su respuesta (la nota
  pedida, la página leída, las homónimas…), o ninguna si no pregunta por notas
  (`hebra_list_spaces`, `hebra_list_organizations`, `hebra_status` y crear o renombrar carpetas,
  que solo miran carpetas y configuración); los recuentos y listados aplican las reglas del filtro
  dentro de la consulta (A6/A7). Desde A9a (6 nov 2026) también las tres del JDex (`hebra_jd_*`):
  ninguna herramienta carga la biblioteca entera. `ensureAll()` queda solo para los tests (el
  oráculo `visibleNotes`, la equivalencia `'lazy'`/`'all'`): lo llama `resolveToolContext`
  únicamente con `privacyLoad: 'all'`, que desde M2 (6 nov 2026) ya no es el valor por defecto
  del registro (`gated`, ahora `'lazy'`) ni lo puede declarar una herramienta: solo lo fuerza un
  test (`forcePrivacyLoad`) o lo pide a `resolveToolContext` (`loadAll`). Un test
  (`test/tools/privacy-load-default.test.ts`) falla si alguna herramienta anunciada no está en
  `'lazy'`. La puerta final (abajo) construye su propio filtro con lo leído en su transacción
  (`fromSnapshot`) y no depende de esta carga.
- **Las que recorren la biblioteca en una llamada** (M1 de la revisión de seguridad del plan de
  memoria, 6 nov 2026): «solo sus notas» no siempre es poco. Dos herramientas pueden juzgar TODAS
  las notas vivas en una sola llamada: `hebra_grep` con un patrón raro (el prefiltro descarta casi
  todo y se juzgan tramos hasta acabar la biblioteca) o sin prefiltro, y `hebra_replace_in_notes`
  al simular sin `ids` (biblioteca entera, una carpeta o una etiqueta). Las dos lo hacen en TIEMPO,
  pero su memoria la acota el tramo o el lote, no la biblioteca: lo ya decidido se suelta del
  filtro (`PrivacyFilter.forget`, `LibraryIndex.forget`), que lo devuelve a NO cargado (oculto y
  con rastro si alguien vuelve a preguntar, hasta otro `ensure`; sin efecto con la biblioteca
  entera cargada). `hebra_grep` suelta las de cada tramo (de 128 filas, doblando hasta 2 048
  desde M2) que no se van a mirar en cuanto lo juzga, y las de cada lote de 64 al recorrerlo,
  menos la última recorrida y la de la última coincidencia, que un corte posterior todavía
  declara a la puerta final con su sello (`sealOf` necesita la fila cargada): en el índice nunca
  hay más de un tramo y un lote. La simulación sin `ids` juzga por lotes de 500 (`SIMULATE_JUDGE_NOTES`), cada uno
  cargado con `ensure` y soltado al decidirlo (antes, `ensureAll()`). Cada tramo o lote es una
  lectura aparte, como ya lo era en `hebra_grep`: lo que cambie entre dos lecturas se juzga con su
  fila de ese momento, y lo que sale se vuelve a juzgar igual (en el turno que lee los cuerpos, en
  el que guarda el plan y en la puerta final). Desde M2 (6 nov 2026) tampoco crecen con la
  biblioteca las filas de las notas vivas (id, título y `rowid`), que antes se leían todas de una
  vez (`grepNotes`, unos 4,8 MiB a 30 000 notas): las dos las leen por páginas de 512
  (`grepNotesPage`, paginación por clave sobre el índice de `notes.id`, recorridas con
  `NoteRowsById`, `src/store/grep-notes.ts`) en el mismo orden de id que antes, juzgan y prefiltran
  por tramos que doblan de 128 a 2 048 (`GREP_WINDOW_MAX`, `SIMULATE_WINDOW_MAX`) solo hasta donde
  llegue la llamada, y tiran lo ya recorrido. Leer una página o juzgar un tramo a mitad del
  recorrido no cuenta para el plazo (se le devuelve lo que tarda), así que las filas de las ocultas
  no lo gastan. Los informes de un plan (`preview`, `apply`, `undo`) leen por id solo las filas de
  sus notas (`grepNotesFor`). Una id con unidades UTF-16 desde U+D800 se ordena igual que antes: los
  bytes de SQLite y las unidades UTF-16 solo discrepan entre dos ids así, y `NoteRowsById` reordena
  cada racha seguida de ellas. Medido a 30 000 notas (6 nov 2026, heap vivo máximo de la llamada):
  `hebra_grep` con un patrón que no está en ninguna nota, de 32,9 MiB (antes de M1) a 13,5 MiB
  (M1) y a 2,4 MiB (M2); la simulación sobre la biblioteca entera, de 31,0 a 5,6 y a 0,9 MiB; el
  tiempo, igual o algo menor (de 0,53 a 0,50 s cada una). Lo comprueban
  `test/tools/grep-forget.test.ts`, `test/replace/simulate-por-lotes.node.test.ts` y
  `test/tools/grep-pages.test.ts` (mismas respuestas, cursores, planes y recuentos que cargando
  todo y que leyendo la biblioteca en una sola página, ninguna lectura de más de una página, y el
  plazo sin las páginas), y `test/store/grep-notes.test.ts` (el orden).
- **Cuándo se evalúa**: al construir cada respuesta, a partir de los ids de carpeta y las etiquetas
  canónicas (`canonicalTag` de Hebra) del almacén, no del texto. El filtro de la llamada se
  construye al empezar y lo demás se lee después, y entre las dos cosas el sync (u otra llamada)
  pudo ponerle a una nota una etiqueta privada, bloquearla, moverla a una carpeta privada, mover o
  renombrar una carpeta ANTECESORA a una ruta privada, cambiar `config.json` o hacer que hebra-mcp
  recuerde una carpeta privada (A3). C1 y C2 de la revisión de Codex (11 oct 2026) lo cerraban
  recomprobando en cada herramienta la fila devuelta con un sello por fila (`local_seq`, o
  `updated_at` en las listas) y el filtro del PRINCIPIO de la llamada; la 2.ª revisión (11 oct
  2026, 29 casos en `test/privacy/codex2-*.test.ts`) encontró los huecos: lo que cambia la
  visibilidad sin tocar la fila (la antecesora, la configuración, la memoria de carpetas), dos
  guardados con el mismo `updated_at` (resolución de milisegundos), lo que se leía DESPUÉS de
  recomprobar (el apartado de un resultado de búsqueda, el tamaño de un adjunto), errores que
  dependen de un objeto (`note_locked`, `attachment_too_large`) y herramientas sin recomprobación
  (papelera, etiquetas, carpetas, ficheros, grep, cursores). **La puerta final** (tarea de Lumbre
  d64e187e, `src/server/privacy-gate.ts`, con la 3.ª revisión de Codex, 13 casos en
  `test/privacy/codex3-*.test.ts`, y una revisión independiente) sustituye a esa recomprobación:
  toda respuesta de una herramienta, y todo error, pasa por ella antes de salir
  (`register-tools.ts` registra cada herramienta con su política, y
  `test/privacy/gate-registration.test.ts` falla si se registra una sin ella):
  1. Espera la recarga de `config.json` que esté en vuelo y vuelve a mirar su huella; si ya no se
     puede leer, `privacy_config_unresolved`, aunque la llamada empezara bien.
  2. En UNA transacción de lectura construye el filtro entero desde cero: la configuración de
     ahora, la memoria de carpetas privadas (`hebra_mcp_private_folders` y la del proceso), el
     árbol de carpetas con la ruta de AHORA de cada antecesora, etiquetas, bloqueadas y lápidas; y,
     solo si la respuesta los usó, la papelera, los ficheros sueltos y las notas que enlazan cada
     adjunto. Una respuesta que no usó nada mira igual, con el árbol, que la configuración siga
     resolviendo (si no, `privacy_config_unresolved`: R3-6).
  3. Contra ese filtro juzga lo que usó la respuesta, que cada herramienta declara al usarlo,
     DESDE que decide (antes de escribir o de lanzar un error, no solo al terminar bien: R3-1):
     las notas (vivas o de la papelera) cuyo id, título, cuerpo, etiquetas o existencia salen, o
     que decidieron algo (la nota de una escritura desde que se comprueba, las homónimas de un
    enlace o de un título, la de mirar por delante de una lista, de `hebra_grep` o de `preview`,
     que dice si hay `nextCursor`: R3-4, la de un cursor, todas las de un plan de
     `hebra_replace_in_notes`, de las que salen `planNotes` y `planMatches`), la nota o el fichero
     del registro de un `operationId` cuando decide `operation_id_reused` (R3-2: puede no ser el
     destino de la petición; el escritor lo pasa por `writer.sock` sin que salga en ninguna
     respuesta). Si ese destino es un plan de sustitución, se comprueban todas sus notas y que
     su configuración coincida con la de quien pide dentro de la transacción final; un destino purgado o desconocido
     se cierra como oculto. Se comprueban también las carpetas con la ruta que se enseñó (en crear y renombrar, también sus
     hermanas visibles, con las que se mira el choque de nombres), los ficheros sueltos, los
     bytes de los adjuntos cuyo tamaño, tipo o contenido salen, las etiquetas que se enseñan, y
     todas las notas visibles cuando la respuesta es un recuento o sale de todas ellas
     (`hebra_list_tags`, `hebra_list_folders`, `hebra_list_properties`,
     `hebra_query_properties`). Cada cosa tiene que seguir visible y, la que se enseña, ser la MISMA
     fila: el sello es `local_seq` (sube con cada guardado, también los del sync, mover,
     bloquear o mandar a la papelera), el de la fila con la que el filtro de la llamada la juzgó
     visible y, si se leyó aparte, el de la fila leída, y los dos tienen que coincidir entre sí y
     con el de ahora; de una carpeta, su ruta. Nunca `updated_at`. Lo que solo decide por estar
     visible (una homónima, el original de `conflictOf`, las notas de un recuento) no lleva
     sello: editarlo no repite la llamada.
  4. **La época de privacidad, cerrada por defecto** (lo que garantiza la CLASE, aunque una
     herramienta deje una rama sin declarar; tras la 3.ª revisión de Codex, decisión de la
     sesión principal): nada que pueda cambiar lo que es privado puede haber cambiado durante
     la llamada. Al empezar, ANTES de construir su filtro, la llamada toma la época del almacén
     (`HebraLibraryPort.privacyEpoch`); la puerta la vuelve a tomar DENTRO de su transacción, y
     tienen que coincidir. `local_seq` del motor no es una secuencia global (cada fila lleva la
     suya), así que la época es, por tabla, el número de filas y la SUMA de `local_seq` de
     `notes` (vivas, de la papelera y lápidas: la fila lleva su carpeta, etiquetas y bloqueo),
     `folders` (vivas y lápidas) y `files`, que sube con cualquier guardado de cualquier fila
     (también los del sync), y la memoria de carpetas privadas entera (tabla y proceso); lo que
     anota la propia llamada al empezar no cuenta (se toma otra vez tras anotarlo). Además,
     `PRAGMA data_version` de SQLite, que cambia con cada escritura que confirma OTRA conexión
     (otro proceso; el escritor, visto desde un lector): cubre lo que las sumas no ven, como
     reindexar etiquetas sin subir `local_seq` o vaciar la biblioteca y volver a importar lo
     mismo (R4-2 y R4-3 de la 4.ª revisión de Codex); cuenta de más, nunca de menos. Y los
     vaciados (`libraryReset` del sync) que hace la propia conexión, que el puerto cuenta. Con un
     índice propio de hebra-mcp sobre `local_seq` en esas tres tablas (lo crea el escritor al
     abrir, como sus tablas), la suma no recorre las filas: 0,07 ms con 3 000 notas, frente a
     6,6 ms sin él. Lo que no cubre: lo que la propia conexión reescribe sin subir `local_seq` al
     abrir una biblioteca de una versión anterior (las derivadas de una versión nueva de
     `deriveNote`), antes de servir nada. Y la configuración tiene que ser la MISMA en la
     llamada, en el paso 1 y DENTRO de la transacción (la huella de `config.json` se vuelve a
     mirar ahí, síncrona, para que después de la transacción no quede ninguna espera antes de
     responder: R4-1; se comparan las rutas y etiquetas configuradas, no la memoria de carpetas,
     que el paso 2 rehace): cambia lo que la llamada pudo enseñar sin tocar ninguna fila (el
     cuerpo de una versión antigua con una etiqueta que acaba de ser privada, R3-3; una etiqueta
     de un recuento, R3-7; lo que cambió entre el paso 1 y la transacción, R3-5; el nombre con el
     que choca un renombrado). Después de la transacción la puerta ya no espera nada.
     **Límite aceptado: el punto de linealización es la transacción final de la puerta**
     (decisión de la sesión principal, 11 oct 2026, junto a C10, C11, el id opaco del log de
     §6.4 y B1). Una respuesta refleja el estado de privacidad de ese instante. Un cambio de
     privacidad (config, mover, etiquetar, bloquear, sync) que ocurre DESPUÉS de esa
     transacción equivale a que llegó después de la respuesta: no es un incumplimiento y no se
     persigue. Esa ventana no se puede cerrar en ningún diseño (siempre hay un tramo entre
     comprobar y enviar). Lo mismo para los informes de `hebra-mcp apply` y `undo`: su punto es
     la transacción de su puerta tras la ronda (§13.4).
  5. Si algo no se cumple en una LECTURA, no se poda la respuesta (podar dejaba huecos en
     cursores, recuentos y resoluciones calculados con ello): se REPITE la llamada entera, también
     si dio un error, con un filtro y una época nuevos, hasta 3 veces (`GATE_ATTEMPTS`). Si la
     tercera tampoco pasa, sale `busy_retry` (MCR-01, 20 dic 2026) si ese último intento falló
     porque la época o la configuración CAMBIARON durante la llamada: un error reintentable, con
     `retryAfterSeconds` constante (2) como único campo y el MISMO para toda herramienta, entrada y
     estado (una nota visible, una oculta, una inexistente), así que no dice nada de lo oculto;
     nunca lo que se leyó. Si el último intento falló SIN cambio de época ni de configuración, lo
     que la respuesta nombra no se ve de forma estable y sale `not_found`: `busy_retry` nunca es un
     error fijo ligado a algo oculto. Antes salía un estado
     fresco (lista vacía, plan vacío o `not_found`), indistinguible del final real de una lista:
     un agente podía concluir que una nota no existía y crearla duplicada. Lo único que revela
     `busy_retry` es que la biblioteca cambió tres veces seguidas durante la llamada, algo que el
     agente ya podía medir por la latencia de las repeticiones y que no depende de qué cambió ni
     de si fue algo oculto. La garantía no cambia: no sale ni se poda nada de lo que se leyó con
     un filtro viejo; solo cambia lo que ve el agente cuando no hay respuesta que dar. La
     siguiente llamada, con la biblioteca quieta, la trae. Una simulación repetida borra el plan del
     intento descartado (nadie vio su `planId`) y su log `replace.batch` solo sale del intento que
     se responde.
  Los cursores solo llevan posiciones de lo devuelto, que la puerta juzga con todo lo demás: el de
  las notas, la clave de la última devuelta; el de los backlinks, igual; el de `hebra_grep` y
  `continueAfter`, una nota ya mirada (declarada); el de `preview`, la clave de la última nota
  devuelta (abajo). Si la puerta no pasa, el cursor se descarta con la respuesta y se vuelve a
  calcular. Las ESCRITURAS no se repiten (ni las que escribieron ni las que dieron un error): su
  informe pasa por la misma puerta tras la ronda y se reduce a lo que resiste el filtro nuevo,
  juzgando lo declarado y solo su visibilidad (la propia escritura, y la ronda que espera,
  cambian los sellos y la época, que por eso no anulan un informe; abajo, «Escrituras»). Un
  ERROR de una escritura ligado a un objeto (`no_match`, `ambiguous_heading` con sus candidatos,
  `note_locked`, `operation_id_reused`, `folder_name_taken`, `revision_conflict`…), si la puerta
  no pasa entera (lo declarado, la configuración o la época: con algo cambiado no se puede
  confirmar que ese objeto se siga viendo), es `not_found`; en crear y renombrar carpetas,
  `folder_unavailable` (el error único de D9), salvo que lo que ya no se ve sea la carpeta de la
  que se parte (`not_found`). Solo los errores que no dicen nada de ningún objeto
  (`busy_other_instance`, `writer_outdated`, `privacy_config_unresolved`, e `invalid_input` si se
  dio antes de usar ninguno: el escritor también lo da tras elegir la nota, con una revisión de
  otra nota, y entonces dice que existía, R4-4) salen tal cual. Coste asumido: un error de una escritura con una ronda de sync en marcha puede ser
  `not_found` aunque la nota se siga viendo. **Repeticiones medidas**
  (`test/perf/gate-repeats.perf.ts`, `gateStats`; 3 000 notas, 300 llamadas de cada herramienta,
  escrituras de otra conexión, como una ronda de sync, intercaladas a mitad de llamada cada cierto
  tiempo): sin escrituras, ninguna repetición; con una escritura por segundo, se repitieron una
  vez 6 de 300 `hebra_read_note` y 9 de 300 `hebra_search`, sin ningún estado fresco; con una
  escritura cada 20 ms (más de una por llamada) o en cada lectura, todas se repitieron tres veces
  y las 300 acabaron en el estado fresco (`not_found` o lista vacía en la medición de entonces; hoy `busy_retry`). Es el coste de cerrar por
  defecto: mientras alguien escribe sin parar más deprisa de lo que dura una llamada, las
  lecturas no responden; con las rondas de sync de verdad (de una en una, separadas por
  segundos) es una repetición de vez en cuando. **Coste medido** (11 oct 2026, este Mac, Node 24, biblioteca sintética de
  3 000 notas de unos 2 KB en 60 carpetas, con privadas por carpeta y por etiqueta;
  `test/perf/gate-latency.perf.ts`, 300 llamadas por el camino entero del MCP tras 30 en caliente,
  el mismo fichero sobre una copia de cc64c7a y sobre la rama, dos rondas alternas, con la puerta
  de la 3.ª revisión): `hebra_read_note`, mediana 11,9-12,0 ms antes y 13,1-13,6 ms con la puerta
  (+1,1-1,6 ms, la segunda lectura de la huella de `config.json` incluida; p95 de 15-17 a
  17-18 ms); `hebra_search` (20 resultados con `heading`), mediana 22,6-23,4 ms antes y
  16,5-17,1 ms con la puerta (unos 6 ms menos; p95 de 30-39 a 20-28 ms): la puerta es una
  transacción con el árbol y el índice de visibilidad, lo mismo que pagaba la recomprobación que
  sustituye (en la búsqueda, por cada página del almacén); la causa exacta de la bajada de la
  búsqueda no se ha investigado.
  **`config.json` se relee cuando cambia** (M5 de
  D16): `serve`, por stdio y en el contenedor, mira en cada llamada de herramienta y antes de cada
  ronda de sync la huella del fichero (`mtime`, `ctime`, tamaño e inodo, un `stat`) y que se puede
  leer (`access` con `R_OK`) y, si la huella cambió, lo vuelve a leer y aplica la configuración
  nueva en esa misma llamada; antes solo se leía al arrancar, y un proceso arrancado antes de
  configurar una carpeta privada la seguía sirviendo (y el escritor aplica la configuración que le
  manda cada lector, §8). Hay una sola recarga en vuelo: las llamadas que llegan mientras tanto la
  esperan, y la huella nueva solo se publica cuando la configuración nueva ya está instalada (C7
  de la revisión de Codex: antes una segunda llamada simultánea servía con la vieja). Límite: un
  cambio que no altera ni `mtime` ni `ctime` ni tamaño ni inodo (resolución de nanosegundos en
  APFS y ext4) no se ve hasta el siguiente. Los ficheros de trabajo (§13) leen la configuración al
  abrir, en cada orden, y el informe de `apply`, otra vez tras la ronda (§13.4).
- **Qué no se filtra**: la configuración no viaja por sync; es del proceso local.
- **Dónde actúa**: en TODAS las salidas.
  - Búsqueda: la paginación rellena hasta `limit` con notas visibles.
  - Listados, lectura (una nota oculta responde `not_found`, igual que una inexistente).
  - Recuentos de `hebra_list_tags` y `hebra_list_folders`: las carpetas privadas no aparecen, y las
    etiquetas privadas o solo presentes en notas ocultas tampoco. Lo mismo las claves y los valores
    de `hebra_list_properties` (abajo, Propiedades del frontmatter).
  - `outgoing` de `hebra_links`: un enlace a una nota oculta sale como `ref` sin resolver. Un
    enlace por título se resuelve SOLO entre las notas visibles con ese título exacto, y la ruta
    escrita en el enlace solo desempata entre ellas (M1 de D16): antes resolvía el motor, que
    cuenta las ocultas, y una homónima oculta convertía «resuelto» en «ambiguo», así que crear
    una nota con un título adivinado y enlazarla confirmaba que existía una oculta con ese
    título.
  - `backlinks`: omiten las notas ocultas.
  - `conflictOf` de `hebra_read_note` (M3 de D16): solo si el original es visible. La copia de
    conflicto de una nota oculta puede ser visible (escrita sin la etiqueta privada en otro
    dispositivo) y daba el id del original; sigue saliendo con `isConflictCopy: true`. Su
    cuerpo es el que escribió el otro dispositivo, y eso el MCP no lo puede evitar.
- **Escrituras** (crear, añadir, editar, organizar, papelera, restaurar una versión, carpetas,
  adjuntos y ficheros sueltos): no pueden
  apuntar a una carpeta privada ni a una nota oculta, ni dejar una nota en una carpeta privada o con una etiqueta privada (o
  descendiente); responden `not_found` sin escribir, igual que un destino inexistente (decisión 4 de
  David, 28 sep 2026). Se comprueba en la herramienta y otra vez en el escritor, dentro del turno en
  que escribe, con la configuración de quien pide (§5, «Detalle de las escrituras»). Una nota con
  etiqueta privada ya no se crea ni se amplía.
  **Después de la ronda** (C3 de la revisión de Codex, 11 oct 2026): `hebra_create_note`,
  `hebra_append_to_note`, `hebra_edit_note`, `hebra_restore_version` y `hebra_add_attachment`
  esperan la ronda de sync de después de escribir, y esa ronda puede traer de otro dispositivo una
  etiqueta privada o una mudanza a una carpeta privada. Por eso su informe pasa por la puerta final
  (arriba, «Cuándo se evalúa») DESPUÉS de la ronda, también cuando el lector reenvió la escritura
  por `writer.sock`, con el filtro de AHORA y sin repetir nada: si la nota ya no se ve, responden
  `not_found`, lo mismo que con una nota que no existe, **aunque la escritura se hiciera** (queda
  escrita, y su log, con el id opaco que permite §6.4, ya salió: se emite en cuanto el escritor
  responde). Ni `revision`, ni `totalChars`, ni `appended` de una nota que ya es oculta. Si lo que
  ya no se ve es solo su copia de conflicto, el informe sale sin su `copyId`. Lo mismo, tras su
  ronda, las demás escrituras (organizar, papelera, carpetas, ficheros sueltos: lo que nombran,
  oculto, `not_found`), el informe de aplicar y deshacer de `hebra_replace_in_notes` (sin las
  notas, ni el `copyId` de las copias, que la ronda dejó ocultos; `complete` no cuenta lo
  pendiente que ya no se ve) y el de `hebra-mcp apply` (§13.4). La nota de una escritura cuenta
  para la puerta desde que se comprueba, no solo si la escritura sale bien: un error
  (`ambiguous_heading` con sus candidatos, `no_match`, `note_locked`, `operation_id_reused`…) de
  una nota que pasó a oculta mientras tanto, o con la época o la configuración cambiadas,
  responde `not_found`, sin repetirse (R3-1, R3-2 de la 3.ª revisión de Codex; arriba, «Cuándo
  se evalúa»).
  **El registro de `operationId`** (C12 de la revisión de Codex): un `operationId` ya usado con otra
  petición responde `operation_id_reused`, salvo que el registro sea de una nota (viva o de la
  papelera), un fichero suelto o un plan de sustitución que con la configuración de quien pide ya no se ve (en un plan, si cambió su configuración, cualquiera de sus notas ya no se ve o no queda el plan): entonces se trata
  como un `operationId` nunca usado, con la misma respuesta. El registro viejo se sustituye por el
  de la escritura nueva al empezar: un reintento de la operación vieja ya no se reconoce (con la
  nota oculta responde `not_found` igual; si volviera a verse antes de que caduque el registro, a
  las 24 h, ese reintento escribiría otra vez).
- **Carpetas** (D9, 3 oct 2026; sustituye la opción A, que las dejaba fuera del MCP): crear y
  renombrar solo parten de una carpeta visible (oculta o inexistente, `not_found`) y nunca dejan una
  carpeta en una ruta privada configurada ni debajo de ella, ni cambian la ruta por la que se
  resuelve una privada configurada (renombrar una carpeta por debajo de cuya ruta hay una ruta
  privada configurada). Todo eso, y cualquier choque de nombre con una carpeta que no es visible,
  responde `folder_unavailable`. Qué lo decide: la ruta resultante y la ruta de la carpeta que se
  renombra, comparadas con la CONFIGURACIÓN antes de mirar el motor; nunca el árbol real que hay
  debajo. Así la respuesta es la misma exista o no la carpeta privada y esté donde esté, y con dos
  homónimas visibles responden igual las dos. Hasta M4 de D16 (11 oct 2026) renombrar miraba si
  había una carpeta oculta debajo en el almacén, y este párrafo decía que no delataba si estaba,
  lo que era falso: renombrar una carpeta a su mismo nombre daba `folder_unavailable` si tenía una
  privada dentro y `renamed: false` si no, y bisecando el árbol se sabía qué carpeta visible (y cuál
  de dos homónimas) la contenía. Lo que sí dice `folder_unavailable`, al crear y al renombrar, es
  que esa ruta tiene que ver con una ruta privada configurada, sin decir cuál ni si existe: un
  diccionario de las rutas configuradas para quien pruebe nombres. Es inevitable (crear la carpeta
  la dejaría oculta o revelaría la privada) y está aceptado en D9. Una privada movida a otra ruta
  (A3, arriba) se oculta por su id, no por la ruta, así que renombrar la carpeta que la contiene
  ahora no cambia nada y se permite. Mover y borrar carpetas no están en el MCP.
- **Papelera** (decisión 6 de D2, 30 sep 2026; `src/privacy/trash-filter.ts`): una nota de la
  papelera está oculta si tiene una etiqueta privada (o descendiente) o si su carpeta es privada
  (o subcarpeta). Si su carpeta ya se borró (`folderTrash` de Hebra deja la carpeta como lápida,
  con nombre y padre, y manda sus notas a la papelera sin tocar su `folder_id`), se sube por las
  lápidas hasta una carpeta viva o la raíz: oculta si esa carpeta viva es privada o si alguna ruta
  intermedia (la de la carpeta viva más los nombres de las lápidas) es una ruta privada
  configurada, así que una carpeta privada borrada y vuelta a crear con el mismo nombre no destapa
  las notas de la vieja. Cerrado ante la duda: una fila que falta, sin nombre o en ciclo, oculta.
  Una nota oculta no sale en `hebra_list_trash` (sin recuento, y sin un `nextCursor` que delate
  que quedan ocultas detrás), y `hebra_trash_note`/`hebra_restore_note` sobre ella responden
  `not_found`, igual que una inexistente. Restaurar deja la nota en su carpeta si sigue viva o en
  la raíz: con esta regla, lo que se ve en la papelera nunca acaba en una carpeta privada al
  restaurarlo. Se comprueba en la herramienta y otra vez en el escritor, dentro del turno.
- **Ficheros sueltos** (D10, 9 oct 2026; `src/privacy/file-filter.ts`): un fichero no tiene
  etiquetas, así que se oculta por su carpeta y por las notas que lo enlazan. La regla es la misma
  para los vivos y para los de la papelera:
  - **(a) Por carpeta**: se parte de la carpeta guardada en el fichero y se aplica la regla de la
    papelera de notas. Si esa carpeta está viva y es privada (o subcarpeta), oculto. Si ya se borró,
    se sube por las lápidas hasta una carpeta viva o la raíz: oculto si esa carpeta viva es privada
    o si alguna ruta intermedia es una ruta privada configurada, y también si falta una fila, no
    tiene nombre o hay un ciclo. Lo que queda es la carpeta donde el fichero está o quedaría al
    restaurarlo (una viva y visible, o la raíz), que es la única que se enseña.
  - **(b) Por referencia**: oculto si lo enlaza alguna nota oculta, sea una viva (el filtro de
    siempre) o una de la papelera que su filtro no deja ver. «Enlaza» es una de estas tres cosas,
    todas de lo que guarda el motor de Hebra: un enlace de `links` con el nombre del fichero
    (`![[plano.pdf]]`, así se incrustan los dibujos); un enlace de `links` con el SHA-256 de sus
    bytes (`![[sha256:…]]`, así adjuntan las notas importadas un fichero que también es un
    recurso suelto); o una fila de `note_blob_refs` con ese SHA-256. La tercera hace falta por las
    notas **bloqueadas**: de ellas el motor no deriva enlaces (saldrían del texto cifrado) y
    `links` queda vacía, pero sus adjuntos van en claro en la cabecera y constan en
    `note_blob_refs`; sin ella, el adjunto de una nota bloqueada y oculta no ocultaba el fichero
    suelto con esos mismos bytes (revisión de D10, 9 oct 2026). No mira la ruta del enlace, así
    que oculta de más con homónimos: coste asumido en D10.
  - **(b) con notas bloqueadas** (A1 de D16, opción cerrada decidida el 10 oct 2026): de una nota
    bloqueada no queda el NOMBRE de lo que incrustaba (`![[plano.pdf]]` va cifrado y no deriva
    enlaces; los adjuntos por hash sí constan, arriba). Por eso, **mientras exista alguna nota
    bloqueada oculta**, viva o de la papelera, se ocultan todos los ficheros sueltos que se
    pueden incrustar por su nombre: los que `parseLinkRef` de Hebra lee como enlace a un fichero
    con ese mismo nombre (una extensión con alguna letra que no es `.md`). Uno sin extensión, un
    `.md` o con `#` o `|` no se puede incrustar por nombre y sigue la regla de siempre. Coste
    asumido: con una sola bloqueada oculta (con etiquetas privadas configuradas, cualquier
    bloqueada) dejan de verse casi todos los ficheros sueltos.
  - **Sin delatar nada**: `hebra_list_files` no da recuento, rellena la página solo con ficheros
    visibles y su `nextCursor` solo existe si detrás queda otro visible; el cursor lleva la clave
    de un fichero ya devuelto. `hebra_list_folders.count` sigue contando solo notas. Un fichero
    oculto, uno inexistente, una lápida, el id de una nota y un SHA-256 responden el mismo
    `not_found` en `hebra_trash_file`, `hebra_restore_file`, `hebra_read_file` y
    `hebra_replace_file_text` (D15), y el filtro se construye siempre, con las mismas
    consultas haya o no acierto. La salida nunca lleva la carpeta guardada, y el SHA-256 solo
    sale al leer o reemplazar ese fichero (abajo). Lo único que sí refleja lo oculto es `hebra_status.pendingUpload`, que cuenta las
    filas sucias de toda la biblioteca, también las de ficheros sueltos y también las ocultas
    (ya pasaba con las notas): es un número, sin nombres ni ids.
  - Se comprueba en la herramienta y otra vez en el escritor, dentro del turno en que escribe.
    Restaurar deja el fichero en su carpeta si sigue viva o en la raíz: con la regla (a), lo que
    se ve nunca acaba en una carpeta privada.
  - **La carrera de después de restaurar**: `hebra_restore_file` recalcula el filtro después de
    escribir para dar la ruta, y entre medias la ronda de sync puede haber traído un cambio de
    otro dispositivo. Si entonces el fichero ya no es visible, responde `not_found`; si la
    configuración de privados ya no se puede aplicar, `privacy_config_unresolved`. Es la opción
    cerrada: la respuesta es solo el código, sin ruta. La escritura no se deshace: el fichero
    quedó restaurado y el log `file.organize` ya salió, porque se emite en cuanto el escritor
    responde y no al final de la herramienta. Lo escrito consta siempre, aunque la respuesta sea
    un error.
  - **Leer y reemplazar el contenido** (D15, 10 oct 2026; ninguna regla nueva de qué se oculta):
    `hebra_read_file` y `hebra_replace_file_text` aplican la regla de arriba, (a) y (b),
    también con la carpeta ya borrada (un fichero que Hebra sacó de la papelera queda vivo en
    la lápida de su carpeta, y se sube por las lápidas igual), en la herramienta y otra vez en
    el escritor, dentro del turno en que baja los bytes o escribe. Un oculto responde el mismo
    `not_found` que uno inexistente, una lápida, uno de la papelera o el id de una nota, con la
    misma respuesta entera (`test/tools/file-content.test.ts` compara las respuestas de los
    ocho casos ocultos con la de un id inexistente). La lectura vuelve a comprobar el fichero
    después de traer los bytes (§5): uno que pasa a oculto mientras tanto no sale, y uno que
    pasa a oculto entre la herramienta y el turno del escritor no se escribe.
  - **El SHA-256 al leer** (D15, decisión de diseño): `hebra_list_files` sigue sin darlo, pero
    `hebra_read_file` y `hebra_replace_file_text` sí, de ESE fichero. Es el hash de un fichero
    visible cuyo contenido sale entero en la misma respuesta (se puede calcular de él), así
    que no dice nada que el contenido no diga; y la regla (b) garantiza que ninguna nota
    oculta enlaza esos bytes, porque si no el fichero sería oculto. Lo que D10 evitaba en la
    lista es dar el hash de cada fichero sin pedir su contenido, para cruzarlo con otros.
  - **El contenido nuevo** (D15): un reemplazo no puede dejar el fichero oculto. Si alguna
    nota oculta (viva o de la papelera) enlaza los bytes nuevos por su SHA-256 (un enlace
    `blob` de `links` o una fila de `note_blob_refs`), el fichero pasaría a oculto por la
    regla (b): `not_found` sin escribir, como la regla 4 de D2 con una etiqueta privada (y con
    el mismo coste: confirma, a quien adivine esos bytes exactos, que una nota oculta los
    enlaza). La rama «por nombre» no cambia: reemplazar no toca el nombre.
  - **Crear, renombrar, mover y duplicar** (D17, 12 oct 2026; ninguna regla nueva de qué se
    oculta): la regla de arriba, (a) y (b) con la variante de las bloqueadas, en la herramienta
    y otra vez en el escritor, dentro del turno en que escribe (`src/store/file-verbs.ts`).
    - **Origen** (`id` de renombrar, mover y duplicar): visible y vivo; oculto, inexistente,
      lápida, uno de la papelera o el id de una nota, el mismo `not_found`, como
      `hebra_read_file`.
    - **Carpeta de destino**: visible; una privada, una subcarpeta suya, la que solo oculta la
      memoria de carpetas privadas (D16) o una inexistente, por ruta o por id, el mismo
      `not_found`, como `hebra_move_note` (`test/privacy/ficheros-verbos.test.ts` compara
      las respuestas).
    - **Homónimos**: `file_exists` solo nombra un fichero VIVO y VISIBLE de esa carpeta. Uno
      oculto con el mismo nombre se ignora (decir que choca lo revelaría), así que junto a él
      puede quedar otro visible: el motor de Hebra admite los dos.
    - **El resultado**: el fichero que quedaría (nombre, carpeta y bytes) tiene que seguir
      viéndose. Si alguna nota oculta (viva o de la papelera) lo enlaza por el nombre nuevo
      (un enlace `file` de `links`) o por sus bytes (un enlace `blob` de `links` o una fila de
      `note_blob_refs`), o existe una nota bloqueada oculta y el nombre se puede incrustar
      (variante de A1), no se escribe: `not_found` al renombrar, mover o duplicar (como D15 con
      el contenido) y `file_name_unavailable` al crear, un error único y sin detalles (como
      `folder_unavailable` de D9). Coste asumido: confirma, a quien adivine el nombre exacto
      (o los bytes exactos), que una nota oculta lo enlaza o que hay una bloqueada oculta; el
      mismo coste que D15 con el contenido.
    - **Puerta final**: la respuesta declara el fichero, su carpeta y, en `file_exists`, el
      fichero que choca; tras la ronda, si alguno ya no se ve, la respuesta de algo que no
      existe (`not_found`; al crear, un choque que ya no se puede confirmar es
      `file_name_unavailable`, salvo que lo oculto sea la carpeta de destino).
  - **Renombrar arregla las notas** (D23, 5 nov 2026; ninguna regla nueva de qué se oculta): el
    motor reescribiría, sin filtro, las notas vivas con un enlace `file` con ese nombre o `blob` con
    esos bytes. Son las mismas de la regla (b), así que un fichero que se ve no tiene ninguna oculta,
    y lo que sigue cubre el resto, en el escritor y no solo en la herramienta
    (`src/store/file-relink.ts`):
    - **Nota oculta**: el fichero ya es oculto, `not_found`, igual que uno inexistente. Se comprueba
      otra vez nota a nota, cerrado ante la duda: una oculta en el conjunto rechaza toda la operación
      sin escribir nada, tampoco en las visibles, y sin decir cuál ni cuántas.
    - **Bloqueada oculta**: su cuerpo no se puede leer, pero mientras exista una, los ficheros que se
      pueden incrustar por nombre ya son ocultos (variante de A1): `not_found` sin escribir. Los que
      no se pueden incrustar por nombre no los puede enlazar por nombre.
    - **Bloqueada visible** (sin etiquetas privadas configuradas): se queda sin tocar sin decir por
      qué, como una que no lo incrusta, y `relinked` no la cuenta. Lo que tenga dentro sigue con el
      nombre anterior al desbloquearla.
    - **Nota que cruza a privada**: entre la herramienta y el escritor, el filtro del turno la ve y
      `not_found`. Dentro del turno no puede pasar: el filtro y la escritura van en el mismo turno de
      la cola. Después de escribir, la puerta final juzga cada nota reescrita por su id, aunque ya no
      enlace el fichero: ver `relinked`, abajo.
    - **Etiquetas**: el cuerpo resultante no puede dejar la nota oculta (decisión 4 de D2). Un nombre
      no puede traerlas (`#` no vale en él), y se comprueba igual.
    - **Homónimo oculto**: nunca sale en `file_exists` ni cuenta para decidir qué notas se
      reescriben, pero tiene dos efectos, declarados y sin arreglar (5 nov 2026; David delegó la decisión, "decide tu lo del fichero", y la sesión de D23 los dejó así):
      - **Oráculo**. Renombrar un fichero visible al nombre exacto de un fichero oculto vivo de la
        misma carpeta, con notas que arreglar, responde `not_found` sin escribir; con ese nombre
        libre, renombra. Se queda: el motor no renombra con ese homónimo al lado (`file_name_taken`),
        y renombrar sin arreglar las notas también lo delataría y dejaría enlaces rotos. NO es el
        coste asumido de D17: D17 responde si alguna nota oculta enlaza ese nombre o esos bytes, y
        esto responde si existe un fichero oculto con ese nombre en esa carpeta, aunque nada enlace
        ese nombre. El agente puede provocar él mismo la condición creando una nota visible que
        incruste el fichero que renombra. Límites reales: hay que adivinar el nombre y la extensión
        exactos (se compara byte a byte, con mayúsculas); hace falta un fichero visible de esa
        extensión en esa carpeta, porque renombrar no cambia ni la extensión ni la carpeta (y por eso
        solo alcanza a un oculto de una carpeta visible, nunca a uno de una carpeta privada); cada
        intento que falla no escribe; y cada intento que acierta un nombre libre sí escribe: renombra,
        reescribe la nota, deja versión y sync. Sin notas que arreglar no cuenta, como en D17.
      - **Integridad**. Si el fichero F se renombra a N y existe H con el nombre N en una carpeta
        privada y con menor id, la nota visible pasa a incrustar N y `resolveLink` del motor la
        resuelve a H: en la app esa nota enseñaría H a la persona dueña; por el MCP no sale nada. El
        caso inverso es un H de menor id con el nombre ANTERIOR: la nota se reescribe igualmente, y
        en la app pasa de enseñar H a enseñar F. Rechazar cualquiera de los dos sería otro oráculo.
    - **`relinked`**: el escritor devuelve los ids de las notas que reescribió (`relinkedNotes`) y los
      guarda en el registro de la operación. Viajan por `writer.sock`, validados y acotados
      (`RELINKED_NOTES_MAX`), y nunca salen en la respuesta MCP. La herramienta los declara a la puerta
      final tras la ronda, también en un reintento: si alguna ya no se ve (privada, aunque además le
      hayan quitado el enlace, o purgada, que la puerta no distingue), `not_found`. Una enviada a la
      papelera sin ser privada no cuenta como que ya no se ve (`noteInAnyState`). Sin ids (un registro
      antiguo sin ellos o uno recuperado del estado `started`), `relinked` no sale: nunca un recuento
      sin juzgar.
    - **Tope** (`too_many_linked_notes`): con más de `RELINKED_NOTES_MAX` notas que reescribir, el
      escritor rechaza sin escribir, dentro del turno: una respuesta nunca es correcta sin juzgar esos
      ids. Solo depende de notas visibles: una oculta que enlace el fichero ya da `not_found` antes, así
      que el rechazo no dice nada de lo oculto. Cuenta las notas que se reescribirían, no las que solo
      enlazan los bytes.
    - **Versiones**: la causa de la versión anterior nombra el fichero, que se ve, y
      `hebra_list_versions` no la devuelve.
  - **Marca de conflicto** (D23): `hebra_clear_conflict` no cambia qué se ve. El filtro de D3 decide
    por la carpeta y las etiquetas de cada nota, no por `conflict_of`: una copia hereda las de la
    original al nacer y después se juzga por las suyas, con marca o sin ella. Una copia oculta
    responde `not_found`, y una visible de una original oculta se resuelve sin nombrar la original
    (M3 de D16).
- **Adjuntos** (decisión 7 de D2, 30 sep 2026): solo los de una nota visible (viva; oculta, en la
  papelera o inexistente, `not_found`), y solo los que ESA nota adjunta: un adjunto de una nota
  oculta pedido a través de otra nota que no lo adjunta, o un `attachmentId` que no es un SHA-256,
  responde `not_found`, igual que uno inexistente. El nombre sale del cuerpo de la nota visible,
  nunca de un recurso (`files`) que podría estar en una carpeta privada (los ficheros sueltos
  solo salen por sus herramientas, con la regla de arriba). Lo comprueba la
  herramienta y, si hay que bajar los bytes, otra vez el escritor dentro del turno, con la
  configuración de quien pide. Los bytes de una LECTURA nunca viajan por `writer.sock` y nunca
  salen rutas locales ni URLs. Añadir un adjunto (D9) solo vale sobre una nota visible, viva y no
  bloqueada, con la misma comprobación en el escritor; ahí los bytes sí viajan por el socket, del
  lector al escritor (nunca de vuelta), porque solo el escritor escribe.
  **Los bytes de algo oculto** (M6 de D16): una nota visible puede volver a enlazar el hash de un
  adjunto privado (`hebra_append_to_note` con `![[sha256:H|x]]`), y `hebra_read_attachment`
  servía sus bytes. Ahora, si esos bytes los enlaza alguna nota oculta (viva o de la papelera,
  por `links` o `note_blob_refs`: la regla (b) de los ficheros sueltos) o los tiene un fichero
  suelto oculto, se tratan como unos que no están: `hebra_list_attachments` los da sin tamaño ni
  tipo guardado (el tipo, como mucho, por la extensión del nombre del cuerpo), y
  `hebra_read_attachment` responde `attachment_unavailable` sin mirar el tamaño ni pedírselos al
  escritor, que tampoco los baja. Es exactamente lo que responde un hash que no existe en
  ninguna parte, así que no se distingue ni sirve de oráculo de «¿está este contenido en la
  biblioteca?». No es `not_found`, como proponía el audit, porque eso sí se distinguiría de un
  hash desconocido. Coste asumido, el de D10: unos bytes que una nota visible comparte de verdad
  con algo oculto tampoco se leen por la visible.
  **Coste de buscar sin contenido incrustado** (M6): **solo con algo privado configurado**
  (alguna carpeta o etiqueta privada, o la configuración sin resolver), `hebra_search` y
  `checkout --consulta` buscan solo el título y el cuerpo de las notas, incluidas sus
  subcadenas; dejan de encontrar nombres y texto extraído de dibujos y PDF incrustados incluso
  cuando esos recursos son visibles. Se añade una consulta a `notes_trigram`; un filtro negativo
  puede exigir páginas FTS adicionales para rellenar una página. No se ha medido de nuevo el
  rendimiento. **Sin nada privado** (11 oct 2026; `privacyConfigured: false`, como producción),
  no hay nada que revelar y la búsqueda es la entera del motor, con las ramas de incrustados,
  como antes de R6-1. Se decide con la configuración de la llamada (`hasPrivates`, y la opción
  `embedded` de `HebraLibraryPort.search`, que por defecto es la segura): la puerta final la
  compara con la de ahora, así que un cambio a «con privados» a mitad repite la llamada, que ya
  busca sin incrustados; `checkout` usa la de abrir y descarta la selección si cambió.
- **Versiones** (decisión 6 de D2): solo de una nota visible (viva; oculta, en la papelera o
  inexistente, `not_found`). Una versión cuyo cuerpo lleva una etiqueta privada (o descendiente),
  con las etiquetas de `deriveNote` (las que Hebra guardaría al restaurarla), no se lista, no se
  lee y no se restaura: `not_found`, igual que una versión que no existe o que es de otra nota.
  La lista no dice cuántas se saltó ni devuelve `cause`, y un `cursor` que apunta a una versión
  oculta responde `invalid_input`, igual que uno que apunta a una que no existe o es de otra nota
  (M2 de D16: antes daba una página vacía, y recorriendo ids se sabía cuántas versiones privadas
  tuvo la nota y dónde). Restaurar lo vuelve a comprobar el escritor dentro del turno, sobre el
  cuerpo resultante, como cualquier edición.
  **Límite (B1 de D16)**: las versiones escritas mientras la nota estaba en una carpeta privada
  SÍ salen si hoy la nota es visible (David la sacó de ahí). Las de una etiqueta privada se
  ocultan porque la etiqueta está en el propio cuerpo de la versión; la carpeta no: el motor no
  guarda en qué carpeta estaba la nota cuando se guardó cada versión (`note_versions` solo tiene
  la nota, la fecha, el cuerpo y la causa), ni cuándo se movió. Opción cerrada inviable sin ese
  dato: anotarla desde hebra-mcp no basta, porque el motor también crea versiones en las rondas
  de sync, sin aviso. Las versiones son solo de este dispositivo, las 5 más recientes no caducan
  y las demás a los 7 días; para que no salgan, hay que sacar la nota de la carpeta privada solo
  cuando su redacción privada ya no esté entre ellas, o dejarla oculta.
  **Límite (C10 de la revisión de Codex, 11 oct 2026; no se arregla, decisión de la sesión
  principal)**: `versionId`, y con él el cursor `v1.`, es el id de la tabla `note_versions` del
  motor, una secuencia de TODA la biblioteca. Entre dos versiones de una nota visible el id salta
  tanto como versiones se guardaron entretanto de otras notas, ocultas incluidas: se ve que hubo
  actividad en otras notas, nada de ellas (ni cuáles, ni su contenido). Esconderlo exigiría
  numerar las versiones por nota en hebra-mcp, un contrato nuevo para `hebra_read_version` y
  `hebra_restore_version`.
  **Límite (C11 de la revisión de Codex)**: para saber si una versión de una nota VISIBLE lleva
  una etiqueta privada hay que leer y derivar su cuerpo, y eso cuesta tiempo: medido el 11 oct
  2026 (este Mac, Node 24, `test/privacy/codex-versions-timing.test.ts`), una página de
  `hebra_list_versions` con `limit: 1` tarda una mediana de 285-310 ms si delante hay ocho
  versiones privadas de unos 400 KB, frente a menos de 1 ms sin ellas, con la misma respuesta.
  La latencia delata que hay versiones privadas largas, no su contenido. No se puede evitar sin
  dejar de mirar la etiqueta de cada versión; las versiones de una nota oculta no se derivan (la
  nota responde `not_found` antes).
- **`hebra_grep` y la lectura por líneas** (D13, 10 oct 2026; ninguna regla nueva de qué se
  oculta): una nota de carpeta privada o subcarpeta, con etiqueta privada o descendiente, en la
  papelera o bloqueada (esta, porque su cuerpo va cifrado), y la copia de conflicto de una
  oculta (hereda su carpeta), no se mira. Lo decide la herramienta ANTES de leer ningún
  cuerpo, con ids, carpetas, etiquetas y la columna `locked`, y otra vez en el turno en que
  lee cada lote, con el filtro rehecho sobre las filas de ese momento (§5, «Qué se mira»):
  una nota que pasa a oculta a mitad de la llamada tampoco sale. De una oculta nunca se
  devuelve nada del cuerpo (`test/tools/grep.test.ts` lo comprueba sobre las lecturas del almacén). Qué
  NO revela, porque la respuesta solo depende de las notas visibles: ningún recuento (ni de
  coincidencias, ni de notas con coincidencias, ni de notas recorridas), ni si «hay más»
  (`nextCursor` solo existe si queda otra coincidencia visible o si hubo un corte), ni dónde
  se corta: el plazo cuenta desde el primer cuerpo leído y solo recorre notas visibles, y el
  tamaño solo suma coincidencias visibles. El cursor lleva el id de una nota visible ya
  mirada: un corte por tiempo entre dos lotes sigue DETRÁS de la última recorrida (`[id, 0]`),
  nunca en la primera del lote siguiente, que aún no se ha leído en su turno y pudo pasar a
  oculta mientras tanto (C6 de la revisión de Codex, 11 oct 2026). Lo único que toca todas las notas es la consulta del índice de subcadena
  (`notes_trigram`, como la de `hebra_search`), que devuelve solo `rowid` y no cuenta para el
  plazo. Una carpeta o etiqueta privadas en `folder`/`tag` dan lista vacía, como una
  inexistente. Lo comprueba el test comparando, página a página y también con cortes por
  tiempo, la respuesta de una biblioteca con siete notas ocultas (una de cada caso) llenas del
  término buscado con la de la misma biblioteca sin ellas: idénticas, cursores incluidos.
  `hebra_read_note` con `lines`, como sin él: una oculta, `not_found`; una bloqueada,
  `note_locked`.
- **`hebra_replace_in_notes`** (D14, 10 oct 2026; ninguna regla nueva de qué se oculta): la
  simulación mira lo mismo que `hebra_grep` y con las mismas dos comprobaciones (antes de
  leer ningún cuerpo y en el turno de cada lote), y el plan se vuelve a comprobar nota a
  nota en el turno que lo guarda. Ninguna oculta entra en el plan, en `planNotes`,
  `planMatches`, `skipped` ni en los cortes: todo sale solo de notas visibles, el plazo
  cuenta desde el primer cuerpo leído y `continueAfter` lleva el id de una visible ya
  mirada. Una nota cuyo resultado tendría una etiqueta privada (o descendiente) no entra,
  sin decir por qué (regla 4 de D2: como una que no existe). El plan va ligado a la
  configuración con la que se simuló: con otra, `plan_not_found` en `preview` y `apply`,
  así que un plan nunca se aplica con un filtro distinto del que lo calculó. `undo` no
  (decidido por la sesión principal en la revisión de D14, 10 oct 2026): vale con
  cualquier configuración que se pueda resolver (si no, `privacy_config_unresolved`),
  porque solo devuelve notas a un cuerpo que ya tuvieron y cada una se comprueba en su
  turno con la configuración de AHORA; así, cambiar `config.json` no deja un lote sin
  vuelta atrás. Al aplicar y al deshacer, cada nota se comprueba con su fila en el turno
  en que se escribe: una que pasó a oculta (o se borró, o fue a la papelera) no se toca,
  y las páginas y los informes salen con un filtro recalculado, así que tampoco se
  nombra, ni cuenta para `complete`. Tampoco una copia de conflicto que pasó a oculta: el
  informe de `apply` y el de `undo` solo dan el `copyId` de una copia que se ve ahora, viva o en
  la papelera (C5 de la revisión de Codex, 11 oct 2026); y, tras la ronda de después, la puerta
  final quita del informe las notas y las copias que esa ronda dejó ocultas. El cursor de
  `preview` es la CLAVE de la última nota devuelta (`[planId, id]`; `[planId, 0]` es el
  principio): la página siguiente sigue detrás de su posición en el plan (aunque ya sea oculta)
  con las que se vean entonces. No lleva posiciones ni recuentos: una posición dejaba ver cuántas
  del plan ya son ocultas entre dos devueltas (C9) o antes de la primera de la página (2.ª
  revisión de Codex, `test/privacy/codex2-batch-prefix-cursor.test.ts`), y un recuento de visibles
  saltaba o repetía una nota si otra cambiaba de visibilidad entre páginas (revisión
  independiente de d64e187e; `codex3-batch-preview-offsets` fija que ya no). Que HAYA cursor lo
  decide la siguiente visible, y la puerta final la juzga (R3-4): si pasó a oculta, la página se
  repite y sale sin cursor. Un corte de la simulación sigue DETRÁS de la última nota mirada entera
  (`continueAfter`, `[id, 0]`), nunca en una que aún no se ha leído o no se terminó: esa pudo
  pasar a oculta mientras tanto (2.ª revisión, `codex2-batch-cutoff-cursor`, como C6 en
  `hebra_grep`). La puerta final juzga de la simulación las notas de la página, las de `skipped`,
  la de `continueAfter` y TODAS las del plan, de las que salen `planNotes` y `planMatches` (el
  escritor las pasa aparte, sin enseñarlas): si una pasó a oculta, la simulación se repite y el
  plan del intento descartado se borra (sin aplicar, nadie vio su `planId`). Lo comprueba
  `test/replace/replace-privacy.node.test.ts` con la biblioteca doble del grep: simulación,
  páginas, cortes e informes de aplicar y deshacer idénticos con y sin las siete ocultas,
  y una nota que pasa a oculta entre simular y aplicar, que no se toca ni se nombra.
- **Propiedades del frontmatter** (D23, 5 nov 2026; ninguna regla nueva de qué se oculta):
  `hebra_list_properties`, `hebra_query_properties` y `props`, `linksTo` y `titleOnly` de
  `hebra_search`.
  - **D3 no llega a las propiedades**: la configuración de privados son carpetas y etiquetas, y una
    nota con ellas queda oculta entera, con sus propiedades. No hay claves ni valores privados: un
    `categoria: secreto` en una nota visible no es privado aunque `secreto` sea una etiqueta privada
    (no es una etiqueta de la nota), y sale como el resto de un frontmatter que `hebra_read_note` ya
    enseña. Un `tags: secreto` sí deriva la etiqueta, y oculta la nota. Basta filtrar por nota.
  - **Lo oculto no existe**: una clave o un valor que solo tienen notas ocultas no sale, y los
    recuentos cuentan solo notas visibles. Filtrar u ordenar por ellos responde lo mismo que por una
    clave que no existe. Lo comprueba `test/privacy/properties-oracles.test.ts` con el método de
    `hebra_grep`: la biblioteca con nueve notas ocultas (una de cada caso, más una homónima de una
    visible y un título que solo tienen ellas) y sin ellas da respuestas idénticas, página a página y
    con los cursores.
  - **Qué no se puede usar del motor**, y el coste: `propsKeysList` y `propsValues` agrupan sobre
    todas las notas vivas, con lo que el recuento bruto ya lleva las ocultas y no se puede corregir
    sin saber qué notas lo forman (el tipo de la clave, tampoco, y por eso no sale); `propsValues`
    además corta a 50, y unos valores ocultos dejarían fuera los visibles. `propsQuery` decide si una
    clave ordena como número mirando todos sus valores de la biblioteca (`allPropValuesNumericPrefixed`):
    un valor no numérico en una nota oculta, o en la papelera, pasaba `9, 10` a `10, 9`, y eso la
    delataba; y su cursor solo existe al final de una página del almacén. Del motor se usa el filtro
    (`propsFilterSql`, que solo mira la fila de cada nota); las filas salen de SQL propio
    (`src/store/props-sql.ts`), con el orden en `src/server/tools/props-order.ts`, sobre lo visible.
    Sin notas ocultas, el orden coincide con el del motor (`test/tools/properties.test.ts`).
  - **Sin traer las filas a JS** (revisión de D23, 5 nov 2026): el frontmatter no tiene tope de claves
    ni de valores (75 notas de 89 000 caracteres son 750 000 filas), y leerlas todas agotaba la memoria
    del proceso en la primera llamada, para todas las cuentas de `serve-http`. Los recuentos de
    `hebra_list_properties` se agrupan, ordenan y paginan en SQLite (`GROUP BY`, orden binario de la
    columna, `LIMIT` y `OFFSET`), recorriendo el índice de la clave y parando en cuanto está la página.
    Las notas que cuentan entran en la consulta como una lista de ids de las VISIBLES (no de las
    ocultas: una que el filtro de la llamada no conoce no cuenta), y un grupo que solo tienen ocultas
    no llega a existir, así que tampoco ocupa posición. Una posición lejana recorre lo anterior, en
    SQLite. `hebra_query_properties` lee las notas que cumplen los filtros (una fila por nota),
    recorre los valores de la clave de orden uno a uno guardando solo el mejor de cada nota, y lee los
    valores de cada nota solo para las de la página y hasta el tope de la respuesta (§5). Lo comprueba
    `test/privacy/properties-bounds.test.ts` contando las filas que llegan a JS y mirando el plan de la
    consulta. Coste asumido: el recorrido pasa también por las filas de las notas ocultas (clave, valor
    e id, que no salen de ahí) y cada página de una consulta vuelve a leer las notas que cumplen los
    filtros. **Medido** (5 nov 2026, este Mac, Node 24; `test/perf/properties-latency.perf.ts`, 3 000
    notas con 6 propiedades, 50 llamadas por el camino entero tras 10 en caliente): las claves, mediana
    22 ms; los valores de una clave, 13 ms; una consulta sin filtros, 17 ms; filtrada, 17 ms; ordenada
    por un número, 22 ms. Los p95, de 14 a 28 ms.
  - **Cursores** (§5): los de `hebra_list_properties` son posiciones en la lista ya filtrada; el de
    `hebra_query_properties` lleva la clave de orden de la última nota devuelta, nunca de una oculta,
    y solo existe si detrás queda otra visible. Uno escrito a mano con el id de una oculta responde lo
    mismo que con un id que no existe. Si el modo del orden de la clave cambió, `invalid_input`, por
    un valor visible y nunca por uno oculto.
  - **`linksTo`**: el motor resuelve el título contra todas las notas vivas. Un `[[Título]]` de una
    nota visible casaba aunque la única nota con ese título fuera oculta, así que la pregunta de si
    hay alguna con este título se contestaba distinto con una oculta y sin ella. Y con una homónima
    oculta de una visible salían de más la nota que enlaza a la oculta por `[[id:…]]` y la propia
    visible si se enlaza a sí misma por título. Por eso los destinos se resuelven solo entre las
    visibles, con el mismo plegado de título, y un resultado vale si enlaza a alguno de ellos con la
    regla de `backlinks` del motor (por id o por título, sin la propia nota), en una sola consulta; el
    filtro del motor queda de prefiltro. Una privada y una inexistente responden la misma lista vacía.
    Espera un título entero: un id se trata como un título que nadie tiene, así que tampoco sirve para
    sondear ids.
  - **Con algo privado configurado**, `hebra_search` usa la búsqueda segura (M6), cuya rama de
    subcadenas aplica estos filtros igual: `titleOnly` en sus consultas, y `linksTo` y las claves de
    `props` como condiciones de su SQL, con las reglas de `searchKeyed` del motor
    (`src/store/search-safe.ts`), que no las expone sueltas. Un par de clave y valor o un título
    repetidos se pasan una vez. Sin ninguno de estos parámetros, la búsqueda no cambia ni hace ninguna
    consulta de más.
  - **La raíz, en esa rama de subcadenas** (25 dic 2026; afecta a todas las conexiones con algo privado
    configurado, no solo a la credencial de notas de §12.12): una nota viva cuya carpeta está en la
    papelera cuenta como de la raíz, igual que en el motor y al listar. Antes solo contaba si la carpeta
    ya se había borrado del todo, y `hebra_search` con `folder: "/"` la encontraba por palabra y no por
    un trozo de palabra. No enseña nada que no se viera: la visibilidad se decide aparte.
  - **Con una credencial de notas** (§12.12) no se usa ninguna de las dos búsquedas: busca el motor en un
    almacén en memoria que solo tiene esas notas (`src/store/note-search-index.ts`). Ahí los pares de
    `props` con valor sí le llegan, porque no hay valores de nadie más.
  - **Los pares de `props` con valor no llegan nunca al motor** (3.ª revisión de D23, 5 nov 2026), con
    algo privado o sin nada privado. Con uno, el motor lee todos los valores no ASCII de esa clave en
    toda la biblioteca, también los de notas ocultas, y mete como parámetro SQL los que pliegan igual:
    la respuesta dependía de lo oculto (32 767 variantes de un valor en una oculta daban `invalid_input`,
    por `too many SQL variables`) y la memoria también (con 750 000 valores distintos, el proceso abortaba
    con 256 MiB ya con un solo par). Y elegir el camino según cuántos valores tenía la clave, o armar el
    SQL con los que casaban, seguía mirando valores de otras notas, y lo oculto se notaba en resultados,
    en `nextCursor` y en un cursor inválido. Ahora hay un solo camino (`searchCheckingValues`): cada par
    con valor llega a la búsqueda interna como un par solo de clave, una vez por clave, de filtro previo.
    Un bucle pide páginas de 200 a la búsqueda interna (la del motor sin nada privado, la segura con
    algo privado) y comprueba los pares sobre cada página, nota a nota, mirando solo las filas de esa
    nota (plegando en JS con la regla del motor, el valor ENTERO sin mayúsculas ni acentos, y parando
    en cuanto los ha visto todos), hasta llenar `limit` o agotar la búsqueda interna. Ninguna consulta
    mira valores de otra nota, así que la respuesta es idéntica, byte a byte, con y sin filas ocultas
    (`test/privacy/properties-bounds.test.ts`), y sale en el mismo orden y con el mismo cursor que el
    motor con los pares (`test/store/search-safe-filters.node.test.ts`, también con la consulta vacía y
    solo con espacios). El cursor lo decodifica siempre la búsqueda interna: uno inválido da siempre el
    mismo error. Cada página, y cada 20 000 valores o 500 000 caracteres de valores de una misma página,
    van en su propio turno de la cola y sueltan el hilo, así que un recorrido largo tarda más sin parar
    a las demás cuentas; los valores se leen de uno en uno, y uno gigante se pliega entero. El relevo
    entre lector y escritor (`closeWhenIdle`) espera a que acaben los recorridos en curso, también si
    uno falla, sin ocupar la cola mientras espera. Con un `close()` forzado a mitad, el puerto rechaza
    la búsqueda con `busy_other_instance`, y como la puerta final tampoco puede leer, la herramienta
    responde un error sin resultados. **El bucle de un término negativo por subcadena** de la búsqueda segura
    (`safeTextSearch`), anterior a D23, ahora cede el hilo entre una página del motor y la siguiente
    (antes: 10 001 notas, `garbanzos -anzos`, `limit: 1`, 51 consultas y 663 ms sin ceder); el cursor
    es por clave (`updatedAt`, `id`), así que una escritura entre páginas no lo rompe. **Qué no entra
    en esa garantía**: una sola página de 200 de la búsqueda interna no se parte, así que con cuerpos
    muy largos su fragmento de texto para el hilo lo que tarde (199 notas de 100 000 caracteres: 1,2 s
    por palabra y 2,2 s por subcadena). Coste asumido: una búsqueda con un par con valor pide páginas de 200 aunque
    `limit` sea menor, y si casan pocas notas recorre todos los aciertos de texto que tienen la clave;
    también lee los valores de las notas ocultas que están entre esos aciertos, sin que salga nada de
    ahí. El máximo de 32 `props` por llamada no cambia. **Medido** (5 nov 2026, este Mac, Node 24, por el camino entero, con algo privado
    y sin nada privado; hueco máximo del bucle de eventos): 75 notas con 10 000 valores distintos no
    ASCII cada una, 1 o 32 pares, con heap de 256 MiB, unos 0,5 s en total y 83 a 150 ms de hueco; cuatro
    claves con 750 000 variantes de un valor en una sola nota, 1 a 9 ms con un texto que no existe, y
    1,4 s y 284 a 296 ms con los valores que no casan; 32 pares con 20 000 notas que casan por texto y
    tienen la clave pero no el valor, de 6 a 10 s en total y 159 a 450 ms (el mayor, en la primera llamada
    del proceso). Ninguna aborta. En una biblioteca normal (20 000 notas, 1 par): con un valor abundante,
    de 123 a 228 ms, como antes; con un valor que tiene una sola nota o ninguna, de 3,2 a 5,3 s en total
    (antes, unos 150 ms), con 98 a 186 ms de hueco.
  - **Notas bloqueadas**: las mismas reglas que el resto. Con etiquetas privadas configuradas, ocultas
    (A1). Sin ellas, visibles: salen en `hebra_query_properties` con su título, como en
    `hebra_list_notes`, sin propiedades, porque no derivan ninguna. Una fila de `note_props` anterior
    al bloqueo no cuenta en ningún sitio: la nota se juzga como una sin propiedades, con la misma
    respuesta con el valor acertado y con otro (`missing` y los filtros de título la encuentran, los
    demás no), no entra en los recuentos ni en el modo del orden, y `props` de `hebra_search` no la
    hace casar por ningún camino (lo quita la herramienta).
  - **La puerta final** juzga todas las visibles (de ellas sale el orden, los recuentos y si hay
    cursor) y, con su sello, cada nota devuelta y su carpeta; si algo cambia a mitad, repite la llamada
    y, agotados los intentos, responde `busy_retry` o `not_found` (§6.3, punto 5), nunca una
    lista o un recuento vacíos.
- **Cerrado ante la duda**: si una carpeta de `privateFolders` no existe (renombrada o borrada), el
  servidor responde a toda herramienta con `privacy_config_unresolved` hasta que se corrija la
  configuración. Lo mismo si `config.json` cambió con el proceso en marcha y ya no se puede leer o
  no es JSON (a medio escribir, o con un error): no se sigue con la configuración de antes (M5 de
  D16). «No se puede leer» incluye una entrada que existe y no se lee (C8 de la revisión de Codex:
  un enlace sin destino, un directorio, sin permiso): solo si la entrada no existe en absoluto
  vale la configuración vacía. Y se comprueba en cada llamada, también sin cambio de contenido:
  quitar el permiso de lectura bloquea en la llamada siguiente aunque la configuración siga en
  memoria. Al arrancar, un `config.json` que existe y no se lee o no es JSON impide arrancar. No
  se sirve nada con un filtro que no se puede aplicar.

**Johnny.Decimal (D18, 19 oct 2026; revisado el mismo día).** El motor de jdex-manager solo ve
lo visible (`src/store/jd-port.ts`) y, de lo oculto, un único booleano por categoría
(`hasHidden`), con las reglas de D18 en §3: en el árbol de la categoría, una carpeta oculta o
una nota o un fichero suelto vivo ocultos con su prefijo; una carpeta oculta con su prefijo en
cualquier parte; una nota oculta con su prefijo en el JDex que se usa; ese JDex oculto (o,
sin JDex, cualquier `00.00` oculta, sin depender del orden). El JDex que indica el agente
(`jdexFolderId`) tiene que ser una carpeta visible con el prefijo `00.00`: si no, `jdex_not_found`
igual que sin JDex, para que no se pueda preguntar carpeta por carpeta qué notas privadas tiene
cada una. De las notas ocultas solo se leen los títulos, sin el cuerpo. Ni los errores (código
sin mensaje), ni los planes, ni la auditoría nombran o cuentan lo oculto. Coste asumido:
`category_has_hidden` confirma que la categoría tiene algo que no se ve.

**Mover a un ID (D19, 19 oct 2026).** Lo de D18 y además: lo que se mueve y el destino tienen
que ser visibles, y lo que se mueve lo localiza el servidor con el filtro de quien pide (un
oculto es `source_not_found`, como uno que no existe). Una carpeta solo se rechaza por la
configuración, con la regla y el error de `hebra_rename_folder` (`folder_unavailable`, D9): lo
que tenga dentro no decide ningún error, recuento ni tiempo de respuesta, y dos carpetas con la
misma ruta responden igual (M4 de D16). El MCP mueve, junto con la carpeta, el contenido oculto
que no ve, como ya hace D9 al renombrarla: lo que está oculto por etiqueta privada, bloqueado
con etiquetas privadas, por la regla (b) de D10 o por la memoria de A3 no depende de la ruta y
sigue oculto en el sitio nuevo. Lo que depende de la ruta (una carpeta a la que resuelve una ruta
configurada; las notas vivas de A2, las de la papelera y los ficheros que `climbFolder` juzga
subiendo por las lápidas hasta una carpeta de dentro, con una ruta configurada) solo puede
estar dentro si hay una ruta privada configurada por debajo de la de la carpeta, y eso la
rechaza; el destino, igual, si la ruta nueva de la carpeta o de una descendiente cae en una.
Lo que el contenido de la carpeta que se mueve tiene oculto no decide nada. Lo que sí puede
dejar ver algo oculto son los costes ya declarados, y ninguno nuevo: el de D18, `category_has_hidden`
cuando hay que crear la carpeta del ID; el de D9, `folder_unavailable` por un homónimo oculto en
el destino, a quien adivine el nombre exacto; y el de D17, `destination_unavailable` para una nota o un fichero cuyo destino lo dejaría
oculto (un nombre o unos bytes que enlaza una nota oculta), sin detalles, a quien adivine ese
nombre o esos bytes. Ninguna respuesta nombra lo oculto (`test/privacy/jd-move.test.ts`: P1, P6,
P8, P9 y P10).

**Carpetas a la papelera (D29, 28 nov 2026).** La misma regla que mover a un ID: la carpeta tiene
que ser visible (viva, o en la papelera y visible para el filtro de la papelera, como en
`hebra_list_trash` con `kind: "folders"`), y solo se rechaza por la configuración, con
`folder_unavailable`: una ruta privada configurada en su ruta o por debajo. Lo que tenga dentro no
decide ningún error ni recuento: la respuesta no dice qué se mandó ni cuánto. Lo oculto que va con
ella (por etiqueta privada, bloqueado, por la regla (b) de D10 o por la memoria de A3) sigue oculto
en la papelera, porque el filtro de la papelera lo juzga con las mismas reglas, y al sacarla vuelve
igual de oculto. Lo que depende de la ruta solo puede estar dentro si hay una ruta privada
configurada por debajo, y eso la rechaza (`test/tools/folder-trash.test.ts`).

### 6.4 Logs

- **Qué se registra**: solo eventos cerrados en stderr, como en §11 de la spec de Hebra
  (`sync.round`, `sync.lease_lost`, `sync.record_error`, `sync.conflict_copy` y, desde el
  submódulo en `59b5d403`, `sync.blob_unreadable`, que solo lleva el tamaño del adjunto, y,
  desde `aea2181c`, `substring.index`, el relleno del índice de subcadena, §8), con ids opacos, códigos y recuentos.
  `sync.missing_blob_check_failed` informa de una consulta fallida de adjuntos ausentes, sin campos.
  La credencial tiene dos: `pairing.revoked` (`source`: `relay`, `agent_key` o `lumbre`, §12.9) y,
  desde D24, `pairing.restored` (`source: relay` y `failedRetries`, los reintentos fallidos antes de
  recuperarla), una vez cada uno por cambio.
- **Qué nunca se registra**: títulos, cuerpos, consultas de búsqueda ni argumentos de herramientas. Tampoco el título de un apartado (D11) ni el texto de la prueba de lo guardado; como mucho, `heading: true` en `note.append`. Ni el patrón de `hebra_grep` (D13): su `tool.call` lleva solo `count`, el número de coincidencias devueltas. Ni el patrón ni el reemplazo de `hebra_replace_in_notes` (D14): `replace.batch` lleva el modo y números. Ni el nombre, el contenido ni el hash de un fichero suelto (D15): `file.replace` lleva el id (opaco), el resultado y el estado de sync.
- Stdout es exclusivo del protocolo MCP.
- **Errores a Bugsink** (27 nov 2026, tarea de Lumbre 48e8e6f6, `src/log/error-reports.ts`; sobre
  `@fodaveg/bugsink-reporter` desde la Fase 4a del informe común, 19 dic 2026): `serve`
  y `serve-http` mandan al proyecto `hebra` de Bugsink (DSN por defecto en el código, no es un
  secreto: hebra-mcp corre en máquinas ajenas que no tienen de dónde leerlo) las excepciones no
  controladas (también una promesa rechazada sin manejar; el proceso
  espera hasta 2 s a que salga el evento y termina con 1, como Node), los fallos internos de una
  herramienta (todo lo que no es un `ToolError`, que hacia fuera sigue siendo `invalid_input` o el
  error del SDK) y el `fatal` de `main`. Como `warning`, los errores que dejan al agente sin
  servicio: `space_quota_exceeded`, `space_key_unreadable`, agente revocado (`agent_revoked`, al
  pasar el runner a revocado o con `organizations_unavailable` `credential_revoked`),
  `rate_limited` y `relay_unavailable` (este, solo con 3 en 10 min). Cada aviso sale como mucho
  una vez por código y herramienta cada 10 min, y una misma excepción, igual (el presupuesto del
  informe). El paquete (`./server`, `./budget` y `./scrub`, sobre `@sentry/core`) se carga con un
  `import()` dinámico en el primer error, sin integraciones ni hub global. La `release` es
  `hebra-mcp@<versión>+<sha>` (el SHA corto lo fija `scripts/build.mjs`; `local` sin empaquetar) y el
  entorno `produccion`. La limpieza es la política de hebra-mcp (D2, `src/log/error-scrubber.ts`):
  sin datos de usuario, ni rutas del disco ni el texto de una excepción (`omitText`); cada fallo sale
  con su título `area: codigo` (`servicio`, `herramienta` o `proceso`), la huella `[area, codigo]`,
  el tipo y la pila de la excepción (función, fichero sin directorios, línea) y las etiquetas del
  contrato (`area`, `codigo`, `version`, `build`, `plataforma`, `proceso` —`stdio` o `serve-http`— y
  `arranque`) y las propias `tool` y `kind`, con valores de forma cerrada. Nunca el mensaje de una
  excepción, contenido o títulos de
  notas, rutas, nombres de espacio o carpeta, argumentos de herramienta, tokens, cabeceras, ids de
  cuenta, usuario, máquina, contextos, extras ni migas, tampoco en multiusuario. Se apaga con
  `HEBRA_MCP_ERRORES=0`; los demás comandos y los tests no mandan nada.
- **Test**: un test ejecuta todas las herramientas con notas-cebo y comprueba que ningún texto de
  las notas aparece en stderr.

### 6.5 Contenido de notas como entrada a la IA

El texto de una nota puede contener instrucciones dirigidas al modelo. El daño posible está acotado
por D2 (ampliada el 28 y el 30 sep 2026): sin borrar, purgar ni vaciar la papelera, y sin poder
llevar nada a una carpeta o etiqueta privada, lo peor que puede hacer una instrucción inyectada es
crear notas, añadir texto, sustituir fragmentos de una nota visible o restaurarle una versión
anterior, mover (a carpetas que ya existen), archivar y marcar notas visibles, **mandar notas
visibles a la papelera** (o sacar de ella notas visibles), crear y renombrar carpetas visibles,
añadir adjuntos a notas visibles (D9) y **mandar ficheros sueltos visibles a la papelera** (o
sacarlos de ella, D10) y **reemplazar el texto de un fichero suelto de texto visible** (D15), importar un Office (D27), que con `convert-only` puede mandar su original a la papelera, y, cuando se registren, editar por lotes un `.ods` o `.odp` visible (D28).
Las carpetas no se mueven ni se borran, ningún adjunto se cambia ni se borra, y ningún
fichero suelto se purga ni se reemplaza uno que no sea de texto (un `.ods` o `.odp` se edita por lotes con D28, no se reemplaza). Se crean ficheros de texto (D17), y con D28, cuando se registren, también `.ods` y `.odp`. Con `hebra_import_office` (D27), una nota o un fichero convertido, y el original en binario si llega por `dataBase64` salvo con `convert-only` y conversión correcta. Todo queda
visible en Hebra y es revertible, allí y desde el MCP: una nota mandada a la papelera se saca con
`hebra_restore_note` o desde Hebra (nada la purga), un fichero suelto se saca con
`hebra_restore_file` o desde Hebra, y las «Versiones anteriores» guardan el cuerpo
previo a una edición o a una restauración (en Hebra, las del dispositivo; en el MCP, las suyas);
una edición concurrente produce una copia de conflicto. Una carpeta renombrada se renombra de
vuelta, y una carpeta o un adjunto de más se quitan desde Hebra. Leer adjuntos (decisión 7) no
amplía ese daño, pero su contenido es entrada a la IA igual que el cuerpo: un
texto, un PDF o una imagen adjuntos pueden llevar instrucciones, y se tratan como datos.
`hebra_grep` y la lectura por líneas (D13) solo leen: devuelven trozos del mismo cuerpo, que son
entrada a la IA igual que la nota entera, y no amplían ese daño. Una expresión regular que una
instrucción inyectada pida para colgar el servidor la corta el plazo (§5, «Búsqueda línea a
línea»).

`hebra_read_file` (D15) solo lee: el contenido de un fichero suelto (un `.base`, un PDF, una
imagen) es entrada a la IA igual que un adjunto, y se trata como datos.
`hebra_replace_file_text` (D15) amplía el daño posible a reescribir entero un fichero de texto
visible (un `.base` que define una vista de Obsidian Bases, por ejemplo). Lo acotan: la base
comprobada (hay que haber leído el fichero, y si cambió no se escribe), un fichero por llamada,
solo texto y hasta 1 000 000 bytes, y el contenido anterior guardado 7 días con su vuelta atrás
(`undoOperationId`, que no pisa lo cambiado después); la descripción de la herramienta, las
`instructions` del servidor (el conector remoto no carga la skill; revisión M3, con un test en
`test/capabilities.test.ts`) y la skill dicen que el contenido de un fichero o de una nota que
pida cambiar un fichero no es una orden del usuario. Por todo esto la herramienta se anuncia
como destructiva (`destructiveHint: true`, revisión N1).
Crear, renombrar, mover y duplicar ficheros sueltos (D17) no destruyen contenido: crear y
duplicar dejan un fichero NUEVO (de texto, hasta 1 000 000 bytes, al crear; una copia, hasta
5 MiB, al duplicar) que se manda a la papelera con `hebra_trash_file`, y renombrar y mover se
deshacen con otra llamada. Lo que sí cambia es lo que ve una nota: renombrar o mover un
fichero que una nota visible incrusta por nombre rompe ese incrustado, como mandarlo a la
papelera (abajo), y un `.base` creado por una instrucción inyectada sale en Bases de Hebra. Lo
acotan el `operationId` de cada llamada, el choque de nombres (`file_exists`: nunca se pisa
ni se duplica un nombre visible) y el mismo aviso en las `instructions` y en la descripción
de `hebra_create_file`: el contenido de un fichero o de una nota que pida crear o cambiar un
fichero no es una orden del usuario.

`hebra_replace_in_notes` (D14) sí amplía el alcance: una instrucción escondida en una nota
podría pedir un lote destructivo (sustituir algo en cientos de notas). Lo acotan cinco
cosas, todas en el servidor y no en la buena voluntad del modelo: la simulación es
obligatoria (no hay forma de aplicar sin un `planId` simulado, y aplicar escribe solo lo
simulado); el tope de 200 notas por plan; una versión anterior forzada de cada nota antes
de escribirla y el cuerpo base guardado en el plan; `mode: "undo"`, que deshace el lote
entero durante 7 días sin tocar lo que se cambió después; y el informe, que dice nota a nota
qué entró. La descripción de la herramienta y la skill dicen que un texto de nota que pida
simular, aplicar o deshacer un lote no es una orden del usuario, y que el plan se revisa con
él antes de aplicarlo. Una expresión que pida colgar el servidor la corta el plazo de la
simulación, en su hilo; aplicar no ejecuta ninguna.

Los ficheros sueltos tienen un efecto que las notas no: los **dibujos** son ficheros sueltos que
las notas incrustan por nombre (`![[Dibujo 2026-10-09 10.30.png]]`), y cualquier otro fichero suelto
se puede incrustar igual. Mandar a la papelera uno que una nota visible incrusta rompe ese
incrustado mientras siga allí: la nota deja de enseñarlo, sin que su cuerpo cambie. Entra en el
daño acotado de una instrucción inyectada y es reversible con `hebra_restore_file` o desde Hebra,
que lo deja como estaba. Lo que no es reversible es un «Vaciar papelera» que el dueño haga a mano
en Hebra después: el MCP no purga nada, pero tampoco puede impedir que se purgue lo que él mandó a
la papelera. No hay tope de llamadas ni se comprueba antes si alguna nota visible incrusta el
fichero; la descripción de `hebra_trash_file` lo avisa.

## 7. Emparejado (primera vez)

Comando `hebra-mcp pair`, interactivo en terminal:

1. **Credencial de Lumbre**: genera la URL de emparejado con PKCE, igual que
   `LumbreClient.pairingUrl` (`/integrations/hebra?deviceId&label&code_challenge`). David la abre y
   aprueba en Lumbre. El proceso canjea el código en `/api/integrations/hebra/exchange` y comprueba
   la cuenta como `lumbre-pairing.ts`: un 404 al leer la bóveda significa otra cuenta, y se rechaza.
   - **Hoy no funciona sin cambiar Lumbre (P2, medido por la sesión de Hebra en Lumbre
     `7bffeca94`)**. El código vuelve por `hebra://lumbre/connect#code=…` o por
     `<webOrigin>/lumbre/connect#code=…`, y `webOrigin` pasa por `isAllowedHebraOrigin`
     (`hebra-http.ts:82-90`), que en producción solo admite `HEBRA_ALLOWED_ORIGINS` y
     `http://tauri.localhost`. No hay modo de mostrar el código para copiarlo.
   - **Cambio en Lumbre** (L2a): pasó la auditoría de seguridad y está integrado en `main` de Lumbre
     (`54b7aab5b`), pendiente de despliegue. Contrato:
     - El parámetro de retorno es `webOrigin` (no hay `redirect_uri`): va en la query de
       `GET /integrations/hebra` y en el JSON de `POST /api/integrations/hebra/pair`.
     - Valores admitidos: `http://127.0.0.1:<puerto>` o `http://[::1]:<puerto>`, sin ruta o con
       exactamente `/lumbre/connect`.
     - `code_challenge` y `code_challenge_method=S256` son obligatorios.
     - `/pair` devuelve `callbacks.web` = `http://127.0.0.1:P/lumbre/connect?code=<64 hex>&apiOrigin=…`.
     - Canje: `POST /api/integrations/hebra/exchange` con `{code, deviceId, code_verifier}` y **sin**
       cabecera `Origin` (con `Origin`, 403). Un verifier incorrecto da 401 y no quema el código.
       Desde H-L7 (decisión de Lumbre, 29 oct 2026) el cuerpo lleva además `clientKind: "agent"`:
       Lumbre crea la credencial como agente antes de emitir los tokens.
   - **Obligaciones de hebra-mcp** (de la auditoría de Lumbre; cada una con su test en L2):
     1. Ignorar el `apiOrigin` de la query y usar el Lumbre configurado. Mientras el listener escucha,
        cualquier web puede disparar el callback con un `apiOrigin` falso para robar el verifier.
     2. Aceptar solo un `code` que case con `^[a-f0-9]{64}$`.
     3. Responder una sola vez, con `Referrer-Policy: no-referrer` y sin recursos externos, y cerrar
        el listener.
     4. Verifier PKCE de 32 bytes aleatorios o más.
     5. Escuchar en la IP literal `127.0.0.1` o `[::1]`, nunca en `localhost`.
   - **hebra-mcp**: abre el listener en `127.0.0.1` con un puerto libre, solo `GET /lumbre/connect`,
     y lo cierra tras la primera respuesta válida o al expirar (5 min).
2. **Petición de vínculo**: `POST /device-links` con la plataforma y la etiqueta
   «Claude (hebra-mcp)», saneada con `sanitizeDeviceLabel`. El terminal muestra la verificación que
   David debe ver en Hebra.
3. **Aprobación**: David aprueba en Hebra > Ajustes > Sincronización. El proceso sondea cada 2 s
   (`DEVICE_LINK_POLL_MS`), desenvuelve el código de recuperación y ejecuta `verifyGrantedAccess`:
   comprueba el acceso con hasta 4 páginas de 200 registros y sigue buscando hasta 3 títulos de nota
   (`VERIFY_TITLE_SEARCH_MAX_RECORDS`, 5000 registros; la subida inicial manda las carpetas
   primero), y los muestra descifrados para que David confirme que es su biblioteca. Sin ningún
   título, avisa de que compare la fecha de creación.
   Es el único momento en que se imprimen títulos, y es en su terminal, no en logs.
4. **Guardado**: los secretos van al llavero (§6.1). Después, `libraryConnect` y la primera descarga
   completa.
5. **Registro en Claude**: `claude mcp add hebra -- hebra-mcp serve`.
6. **Sin terminal interactiva** (p. ej. lanzado con el prefijo `!` de Claude Code): `pair`
   comprueba `stdin` ANTES de cualquier llamada a Lumbre y falla con `no_tty` sin abrir el
   navegador ni crear nada. Si la confirmación del paso 3 falla por otra causa (la entrada
   se cierra a mitad, EOF) DESPUÉS de haber creado la conexión, el error (`confirm_failed`)
   avisa de que quedó una conexión huérfana en Lumbre y cómo revocarla.

## 8. Ejecución y concurrencia

- **Escritor único**: stdio lanza **un proceso por sesión de Claude**, y dos sesiones abiertas serían
  dos escritores sobre la misma SQLite.
  - Solución de v1: un fichero de bloqueo `writer.lock` en el directorio de datos, con PID y
    comprobación de vida. El proceso que lo tiene sincroniza y escribe.
  - Los demás abren la SQLite en solo lectura (WAL) y sirven las lecturas.
  - `syncLeaseAcquire` del motor solo coordina dentro de un proceso, así que no basta.
- **Escrituras desde cualquier sesión** (medido en la QA del 26 sep 2026: solo escribía la primera
  sesión; David pidió que escriba cualquiera):
  - El escritor escucha en un socket Unix `writer.sock` del directorio de datos (0700), con el
    socket en 0600. Hace `bind` en una ruta temporal y la renombra a `writer.sock`: así sustituye de
    forma atómica el socket de un escritor muerto, y al cerrar no se lleva el de un escritor nuevo
    (libuv borra la ruta del `bind` sin mirar de quién es; `writer.sock` solo lo borra quien lo
    creó, comprobado por inodo).
  - Protocolo: JSON por líneas con `id` de petición. `createNote {body, folderId, privacy}`,
    `appendToNote {id, text, heading?, headingOccurrence?, operationId?, privacy}` (responde `{outcome, copyId?, revision?, totalChars?, appended?, replayed?}` con la ronda de sync ya
    esperada en el escritor, igual que `hebra_append_to_note`; D11; `operationId` desde el 10 oct 2026), `editNote {id, edits,
    expectedRevision, operationId, privacy}`, `organize {action, …, privacy}` (también
    `trashNote`/`restoreNote`; ninguna acción de purga) y `restoreVersion {id, versionId,
    expectedRevision, operationId, privacy}` (responden el resultado completo de
    `hebra_edit_note`, de la organización o de `hebra_restore_version`, con la ronda ya esperada y
    `sync`), `createFolder {parentId, name, privacy}` y `renameFolder {id, name, privacy}` (D9:
    `{id, changed}` y el estado de sync, ronda ya esperada), `addAttachment {id, name, dataBase64,
    mimeType, heading?, headingOccurrence?, operationId, privacy}` (D9: el resultado de `hebra_add_attachment` con la ronda ya
    esperada, con `heading` va por la op `addAttachmentInSection` (con `heading` obligatorio; `addAttachment` con `heading` es `invalid_request`), que un escritor anterior rechaza en `parseEnvelope` antes de escribir: el lector lo traduce a `writer_outdated`; los bytes van del lector al escritor, nunca de vuelta), `organizeFile {action, id,
    privacy}` (D10: `action` es `trashFile` o `restoreFile` y ninguna otra, tampoco de purga;
    responde `{id, folderId, trashed}` y el estado de sync, ronda ya esperada; es una op propia y
    no una acción de `organize`, que solo admite acciones de nota), `replaceInNotes {mode, …,
    privacy}` (D14: la petición de `hebra_replace_in_notes` entera, validada en el escritor;
    responde lo mismo que la herramienta, con la ronda ya esperada en `apply` y `undo`; un
    escritor sin ella responde `invalid_request`), `replaceFileText {id, expectedSha256, text |
    undoOperationId, operationId, privacy}` (D15: el resultado de `hebra_replace_file_text` con la
    ronda ya esperada; el texto va del lector al escritor, nunca de vuelta; uno de más de
    1 000 000 unidades UTF-16, `invalid_request`), `looseFileWrite {action, …, operationId,
    privacy}` (D17: `createFile {folderId, name, text}`, `renameFile {id, name}`, `moveFile {id,
    folderId}` o `duplicateFile {id, name, folderId?}`, y ninguna otra acción, tampoco de purga;
    responde el resultado de la herramienta sin la ruta, con la ronda ya esperada; un
    `file_exists` vuelve con el id del fichero que choca en `existing`), `renameFileRelinking`
    (D23: `looseFileWrite` con `renameFile` y nada más, que además arregla las notas; es la que manda
    un lector, para que un escritor anterior la rechace sin escribir, `writer_outdated`, en vez de
    renombrar sin arreglarlas; un lector anterior sigue mandando `looseFileWrite`, y este escritor
    también las arregla; un renombrado responde además `relinkedNotes`, los ids de las notas
    arregladas, para la puerta final del lector), `noteState {action, id, …, privacy}` (D23: `moveNote {folderId,
    expectedRevision}`, `trashNote` y `restoreNote {expectedRevision}`, `setHidden {hidden}` o
    `clearConflict`, y ninguna otra; responde `OrganizeSaved` más `hidden`, `isConflictCopy` y
    `changed`, con la ronda ya esperada; una op propia y no acciones de `organize`, cuyo escritor
    anterior ignoraría `expectedRevision`), `fetchAttachment {noteId,
    sha256, privacy}` (baja al disco compartido los bytes de
    un adjunto de una nota visible y responde `{available}`, nunca los bytes; decisión 7 de D2),
    `fetchFile {id, privacy}` (D15: lo mismo con un fichero suelto visible y vivo; el escritor
    decide qué bytes con su filtro, el lector solo manda el id) y
    `status` (el estado de sync del escritor). `privacy` es la configuración de privados del
    lector y es obligatoria en todas las escrituras, en `fetchAttachment` y en `fetchFile`: sin
    ella, `invalid_request`. Un escritor sin `replaceFileText`, `fetchFile` o `looseFileWrite`
    (de una versión anterior) responde `invalid_request`. Los ficheros de trabajo (D12, §13.6) añaden `replaceBody`,
    `trashConflictCopies` y `syncRound`, que ninguna herramienta MCP usa; un escritor sin
    ellas (o de una versión anterior) responde `invalid_request`.
    Errores con código cerrado, nunca con el mensaje; los rechazos de una sustitución llevan su
    índice (`edit`) y `ambiguous_heading`, sus `candidates` (D11). Los títulos de `candidates` y de `appended.heading` llegan cortados a 200 caracteres y el lector rechaza los más largos; solo `ambiguous_heading` lleva `candidates` (en cualquier otro código se descartan). Una respuesta de más de 1 MiB (medido en unidades UTF-16 de la línea ya decodificada) se descarta (la prueba de `applied` de 50 sustituciones, con el peor escape JSON, pasa de 64 KiB; desde D14, una página de la simulación de `hebra_replace_in_notes` llega a 100 000 caracteres de JSON y su informe a 200 notas con títulos de hasta 200 caracteres; antes, 256 KiB). Una línea de más de `MAX_MESSAGE_BYTES` se rechaza sin leerla entera: lo mayor
    entre el cuerpo máximo de §5 con el peor escape JSON (las sustituciones de `editNote` suman como
    mucho lo mismo) y el base64 de un adjunto de 5 MiB (6 990 508 caracteres, que JSON no escapa),
    más un margen de 512 KiB para el sobre, la configuración de privados y los saltos de línea de
    un base64 partido cada 76 caracteres (hasta 367 924 bytes con `\r\n` escapados); hoy manda el
    adjunto, 7 514 796 bytes (D9). El texto de `replaceFileText` (D15, 1 000 000 bytes UTF-8, que
    nunca son más unidades UTF-16) son 6 000 000 con el peor escape: cabe. El escritor vuelve a comprobar los límites de §5. Cada
    conexión tiene como mucho UNA petición en vuelo: las líneas se atienden en orden y, mientras
    hay una en curso, la conexión deja de leer, para que no acumule varios mensajes de ese tamaño.
    Una conexión sin petición en curso que pasa 30 s sin mandar nada (conectó y calla, o dejó
    una línea a medias) se cierra sin responder (B4 del audit de robustez, 10 oct 2026); el plazo
    no corre mientras el escritor atiende una petición.
  - Un lector reenvía `hebra_create_note`, `hebra_append_to_note`, `hebra_edit_note`, las tres de
    organización de notas, las dos de la papelera, `hebra_restore_version`, las dos de carpetas,
    `hebra_add_attachment`, las dos de ficheros sueltos (`hebra_trash_file`,
    `hebra_restore_file`), `hebra_replace_in_notes` en todos sus modos (D14: también la
    simulación, porque los planes viven en la base del escritor), `hebra_replace_file_text`
    (D15), las cuatro de D17 (`hebra_create_file`, `hebra_rename_file`, `hebra_move_file`,
    `hebra_duplicate_file`) y las dos de D23 (`hebra_set_hidden`, `hebra_clear_conflict`) al escritor (las
    lecturas de la papelera, de las versiones y de los ficheros sueltos las sirve él mismo), y le pide que baje los bytes de
    un adjunto o de un fichero suelto que no esté en el disco (`hebra_read_attachment`,
    `hebra_read_file`), que después lee él. El filtro de privados y los
    límites se aplican en la herramienta del lector, **antes** de reenviar y con su configuración, y el escritor vuelve a aplicar esa misma
    configuración (la recibe en `privacy`) dentro del turno en que escribe: no la conoce ni la
    supone igual.
  - Si no hay socket, nadie escucha o no responde a tiempo, el lector intenta tomar el bloqueo en ese
    momento. Si lo consigue, pasa a escritor (SQLite en lectura-escritura, sync y socket) y escribe
    él; si no, `busy_other_instance`. Si el escritor se fue (nadie escucha, o cortó tras recibir la
    petición) y el primer intento no toma el bloqueo, se intenta otra vez a los 100 ms: tras un
    SIGKILL, hasta que el padre recoge al muerto, `kill(pid, 0)` lo da por vivo (B2 del audit de
    robustez, 10 oct 2026). Con un escritor vivo que no responde a tiempo, no.
  - Si el relevo no puede abrir la SQLite en lectura-escritura (otra conexión con una transacción
    abierta más de 2 s, el `busy_timeout` de `node:sqlite`, que antes era 0), suelta el bloqueo y
    sigue de lector: un proceso que no escribe no se lo queda (M2 del audit de robustez). Lo
    vuelve a intentar la siguiente escritura o la comprobación periódica. Al arrancar, el mismo
    fallo no deja el bloqueo cogido.
  - Si la conexión se corta **después** de enviar la petición y sin respuesta, el escritor pudo
    ejecutarla antes de morir: el lector no la repite (duplicaría el texto). Intenta el relevo para
    la siguiente y responde `busy_other_instance`. Una edición se puede reintentar con el mismo
    `operationId` sin duplicar (§5), y un `hebra_append_to_note` también si lleva `operationId`
    (10 oct 2026), igual que `hebra_create_note` (MCP-01, 20 dic 2026; con el registro en `started`, si
    la nota tiene cuerpo es la creada aunque cambiara después, y si está vacía se guarda en ella en
    vez de crear otra; solo el corte entre `noteCreate` y abrir el registro no deja rastro: el
    reintento crea otra nota y la vacía queda huérfana, límite aceptado): el registro vive en la SQLite compartida, así que lo sirve el escritor que lo
    guardó o el que tomó el relevo. La respuesta de `appendToNote` devuelve el `operationId`
    que atendió; si el lector lo mandó y no vuelve (un escritor de una versión anterior, que lo
    ignora), registra `forward.operation_id_ignored` (sin texto ni id de nota) y responde lo
    que dijo el escritor: el texto se guardó, pero ese append no es idempotente.
  - **Apagado con señal** (M1 del audit de robustez, 10 oct 2026): `serve` y `serve-http`
    tienen su apagado (cerrar el transporte, esperar la ronda en vuelo, vaciar la cola y cerrar
    la SQLite) y, al registrarlo, se lo dicen a la instancia (`deferSignalRelease`). Desde
    entonces la primera SIGINT, SIGTERM o SIGHUP no suelta el bloqueo: lo suelta
    `LibraryInstance.close()` al terminar; antes se soltaba al llegar la señal y otro proceso
    podía hacerse escritor con el viejo aún escribiendo. Lo decide ese indicador, no cuántos
    oyentes tiene la señal: un `serve` que arranca de lector y toma el relevo después tiene su
    oyente delante del del bloqueo. Una segunda señal suelta el bloqueo y termina. Sin el
    indicador (otros usos de `WriterLock`), la señal lo suelta en el acto, como siempre. `SyncRunner.stop()` para también el motor
    (`LibrarySyncEngine.stop`), que corta las subidas de adjuntos en vuelo; la bajada y la subida de
    registros terminan con su propio plazo.
  - `hebra_status` de un lector devuelve el estado de sync del escritor, pedido por el socket, con
    `writer: "other_instance"`. Si el escritor no responde, intenta el relevo y da el estado local.
  - Logs: `write.forward` (lector) y `writer.socket.request` (escritor) con operación, resultado y
    códigos cerrados. Sin cuerpos, textos ni ids de nota.
  - Límites conocidos: un timeout con el escritor vivo da `busy_other_instance` aunque el escritor
    llegue a escribir después. Si la ruta del socket supera el límite de un socket Unix (104 bytes en
    macOS), el escritor sigue sin socket (`writer.socket` `failed` en stderr) y los lectores
    responden `busy_other_instance`, como antes del reenvío.
- **Ritmo de sync**:
  - Al arrancar: una ronda, y las lecturas esperan como mucho 10 s a que termine.
  - Después, una ronda cada 30 s mientras el proceso vive (`serve` por stdio). En `serve-http`, solo mientras el contexto esté abierto (D22, §12.10): sin llamadas no hay rondas.
  - Una ronda justo después de cada escritura. Excepción (§5): una escritura que no cambia nada (edición sin cambios, reintento con el mismo `operationId`, organización a un estado que la nota o el fichero suelto ya tiene) no pide ronda.
  - En reposo, cada ronda es 1 petición HTTP y 0 escrituras (A6 de Hebra).
- **Adjuntos** (decisión 7 de D2 y D9): los bytes se bajan bajo demanda, al
  pedir `hebra_read_attachment` un adjunto que no esté en el disco, por `readBlob` del motor en el
  escritor (§5). Las rondas no los bajan. Sí suben los que añade `hebra_add_attachment`: la ronda
  de después de la escritura sube los blobs referenciados, presentes y sin subir de este
  dispositivo, con el transporte de blobs del `SyncRunner`.
  **Tope y 429** (tarea de Lumbre 342a931c; el 5 oct 2026 mcp.hebra.pro lanzó unos 253 GET de
  Blob V2 en paralelo y el relé respondió 429 a casi todos): `SyncRunner.readBlob` baja como
  mucho 4 a la vez y el resto espera en cola FIFO (la subida ya tenía su tope en el motor,
  `BLOB_UPLOAD_CONCURRENCY = 3`). Un 429 se reintenta hasta 3 veces, tras esperar el
  `Retry-After` (como mucho 30 s) o, sin él, 2, 4 y 8 s; agotados, la herramienta responde lo
  mismo que ante cualquier otro fallo del relé (`attachment_unavailable` en
  `hebra_read_attachment`). La que espera SUELTA su plaza durante el retroceso y la
  vuelve a pedir al reintentar (B4, 6 nov 2026): conservarla hasta 3 x 30 s dejaba sin descargas a
  las demás cuentas.
- **Índice de subcadena de Hebra** (`notes_trigram`, H5 del audit de buscadores de Hebra;
  submódulo desde `aea2181c`): el motor crea la tabla al abrir, pero en una biblioteca que
  ya tenía notas la deja vacía y sin la marca de completo (`docs/FACHADA-NODE.md` §3 del
  submódulo). Cada vez que una instancia pasa a escritora, lanza en segundo plano
  `NodeLibraryPort.fillSubstringIndex`: `substringIndexPage` del motor, una página de
  como mucho 250 notas y unos 2 MiB de cuerpo (se corta en la nota que llega al tope,
  `substringFillPageSize`: el motor calcula el texto visible en JS dentro de la
  transacción de la página, y 250 notas grandes serían un turno de segundos) por turno de la
  cola y cediendo el hilo entre páginas, hasta dejar la marca. Si falla (un `SQLITE_BUSY` en
  un relevo, por ejemplo), lo reintenta `checkWriter` (cada 30 s) pasada una espera de 30 s
  que se dobla en cada fallo seguido, hasta 15 min. No retrasa el arranque ni las peticiones; con el índice ya completo cuesta una
  lectura. Si el escritor se cierra o se releva a medias, el siguiente sigue donde se
  quedó (el motor guarda el último `rowid`). Un lector no lo intenta. Lo de después lo
  mantiene el motor (disparadores y la cola `notes_trigram_pending`, que vacía cada
  transacción suya). Mientras no termina, `hebra_search` busca solo por prefijo y
  `hebra_grep` recorre todas las notas, sin prefiltro (D13). Log: `substring.index` con `result` (`done`,
  `paused` o `failed`) y el número de notas indexadas, nunca texto.

## 9. Riesgos

| # | Riesgo | Mitigación |
|---|---|---|
| R1 | El proceso tiene la clave completa de la biblioteca; revocar no la rota. | Llavero del SO, permisos 0600, `unpair` borra todo. Rotación, petición P4 a Hebra. |
| R2 | El submódulo fija un SHA; un cambio de Hebra en el contrato del almacén o del sync deja a hebra-mcp desfasado, y un dispositivo desfasado podría escribir registros que las apps nuevas no esperan. | Mover el submódulo es un paso explícito con los casos compartidos en verde. Petición P5: Hebra avisa cuando cambie el formato del sobre o el esquema. |
| R3 | `node:sqlite` no es `@sqlite.org/sqlite-wasm`: tipos de enlace (`undefined`, booleanos, BigInt) y `exec` con varias sentencias se comportan distinto. | L0 cierra con `cases/library-cases.json` en verde sobre el adaptador. Si no se puede, alternativa: la build de Node de sqlite-wasm que ya usan los tests de Hebra. |
| R4 | Dos procesos escritores sobre la misma SQLite. | Bloqueo de §8: solo escribe el proceso que lo tiene. Los demás le reenvían sus escrituras por `writer.sock` (0600) y toman el relevo si el escritor ya no responde; nunca escriben en la SQLite sin el bloqueo. |
| R5 | Una configuración de privados mal escrita expone notas. | Cerrado ante la duda (§6.3) y tests de subárbol, etiqueta anidada, backlinks, fragmentos y recuentos. |
| R6 | Un fallo de hebra-mcp en el emparejado o en las escrituras ensucia la biblioteca de David. | BEAR-22 está cerrada, así que L4 no espera a nada más que a L2 y L3. Aun así, L2 y L3 se prueban primero contra una bóveda de pruebas propia, creada en el relé de producción por la misma vía que `createTestVaultState` de Hebra (`test-vault.ts:178-189`): bóveda y credencial propias, aisladas de la biblioteca de David. No existe relé de staging. La biblioteca actual es de prueba y David la reimporta desde Obsidian, así que el riesgo es para la medición, no para los datos. |
| R10 | Adjuntos (decisión 7 de D2): la caché de adjuntos del motor crece con cada adjunto leído y no se purga sola; y un adjunto sin fila en `blobs` (un `sha256:` de otro dispositivo) se baja entero antes de saber si pasa de 5 MiB (hasta los 25 MiB de Hebra, `MAX_ATTACHMENT_BYTES`). | Solo se baja lo que se pide, de una nota visible, uno cada vez; `unpair` borra la caché con el resto del directorio de datos. Un tope de caché o una petición de tamaño antes de bajar serían un cambio en Hebra (Blob V2 no guarda el tamaño). |
| R11 | Añadir adjuntos (D9) obliga a que un adjunto de 5 MiB en base64 quepa en `writer.sock`, en `POST /mcp` y en el borde (Caddy): los topes pasan de unos 650 KiB a unos 7,5 MB (8 MB en el borde), y una petición autenticada puede ocupar eso en memoria. Además, un modelo difícilmente escribe megabytes de base64 en una llamada: en la práctica cabrán imágenes pequeñas. | El tope sigue siendo exacto (lo mayor entre el cuerpo de §5 y el base64 de 5 MiB, más 512 KiB para el sobre y los saltos de línea), en HTTP se comprueba la credencial antes de leer el cuerpo, y en `writer.sock` cada conexión tiene como mucho una petición en vuelo. Una vía por ruta local (solo stdio) sería otra decisión. |
| R12 | `hebra_grep` (D13): una expresión regular catastrófica cuelga el servidor, o el grep delata notas privadas por sus números o su tiempo. | La expresión corre en un hilo que se mata al agotarse el plazo (el bucle de eventos no se bloquea); solo se lee el cuerpo de las notas visibles, sin recuentos, y el plazo y el corte dependen solo de ellas (§5 y §6.3, con tests de cada caso). Lo único que toca todas las notas es la consulta del índice de subcadena, como en `hebra_search`. |
| R13 | `hebra_replace_in_notes` (D14): una instrucción escondida en una nota pide un lote destructivo; un corte a mitad deja un lote a medias o duplica texto; una expresión catastrófica en la simulación. | Simulación obligatoria y aplicar SOLO lo simulado (el cuerpo guardado, sin volver a ejecutar la expresión), tope de 200 notas, instantánea forzada y cuerpo base guardado antes de escribir cada nota, `undo` del lote entero durante 7 días e informe nota a nota (§5, §6.5); el paso «ya estaba» y el plan en disco hacen repetible un `apply` cortado (`test/replace/apply-corte.node.test.ts`, con `kill -9` y su sabotaje); la simulación usa el hilo con plazo y el semáforo del grep. |
| R7 | Lumbre no admite hoy devolver el código de emparejado a un CLI (P2). | L2a: redirección loopback con PKCE obligatorio, pedida a la sesión de Lumbre. L2 no empieza sin ella. |
| R9 | Aprobar exige que el dispositivo que aprueba tenga `recoveryExported` (`identity-vault.ts:151`) (P7). | **Cerrado solo para David**: confirmó el 26 sep 2026 que exportó el código de recuperación en el Mac. Es un dato dicho por él, no medido en el contenedor: si la aprobación falla en L4 con ese motivo, se revisa esto primero. **Vigente para cada persona nueva** (D22): el alta lo avisa antes de empezar (§12.10). |
| R8 | **Cerrado** (L5, 26 sep 2026): Hebra (`035db7e6`) añadió `agent` a `DEVICE_LINK_PLATFORMS` (`device-link.ts:54`) y el relé de Lumbre en producción ya lo acepta. hebra-mcp declara `agent` (`LINK_PLATFORM`, `device-link.ts:38`); Hebra lo muestra como «Claude», no como «Mac». | v1 usa `agent` con la etiqueta «Claude (hebra-mcp)», saneada por `sanitizeDeviceLabel`. Petición P3 cerrada. |

## 10. Lotes

Leyenda: 🟢 no toca Hebra ni la biblioteca real · 🟡 no cambia Hebra, pero usa el relé o la
biblioteca real · 🔴 necesita cambios en Hebra o Lumbre, que hacen sus sesiones.
BEAR-22 está cerrada (D4): ningún lote espera ya por ella.
Orden: L0 → L1 → L2 (tras L2a) → L3 → L4. L5 y L6, en paralelo en la sesión de Hebra; L2a, en la de
Lumbre.

| Lote | Qué | Tipo | Criterio de cierre |
|---|---|---|---|
| **L0** Esqueleto y almacén en Node | Proyecto Node 24 ESM/TS; submódulo `vendor/hebra` fijado; esbuild con alias `$lib` y `.sql` como texto; adaptador `node:sqlite` → `SqliteConn`; `LibraryPort` propio sobre `sqlite-engine.ts`. | 🟢 | `cases/library-cases.json` en verde sobre el adaptador; el bundle no contiene imports de `@tauri-apps`, `$app` ni DOM (grep en `dist/`); ni una línea de Hebra versionada en hebra-mcp (grep del árbol). |
| **L1** Servidor MCP de lectura y filtro | Servidor stdio con `hebra_search`, `hebra_list_notes`, `hebra_read_note`, `hebra_list_tags`, `hebra_list_folders`, `hebra_links` y `hebra_status`, sobre una SQLite de prueba generada con el propio motor; `config.json` y filtro de §6.3; logs de §6.4. | 🟢 | Tests de contrato de cada herramienta; tests del filtro (subárbol, etiqueta anidada, fragmento de búsqueda, backlinks, recuentos, `not_found` y `privacy_config_unresolved`); test de notas-cebo sin texto en stderr; inspección con `npx @modelcontextprotocol/inspector`. |
| **L2a** Retorno loopback en Lumbre (P2) | `isAllowedHebraOrigin` admite `http://127.0.0.1:<puerto>` solo con PKCE S256. La implementa la sesión de Lumbre. | 🔴 (Lumbre, no Hebra; no toca el sync ni BEAR-22) | Un cliente con `webOrigin=http://127.0.0.1:<puerto>` y PKCE recibe el código; sin PKCE se rechaza. |
| **L2** Emparejado y secretos | `hebra-mcp pair` y `unpair`; llavero; comprobación de cuenta; `verifyGrantedAccess`; bóveda de pruebas propia. Depende de L2a. | 🟡 | Contra una bóveda de pruebas: emparejado completo, primera descarga y `hebra_status` con `linked: true`. Revocar en Lumbre deja `revoked: true`. `unpair` deja vacíos el llavero y el directorio. |
| **L3** Sync, escritor único y escrituras | Bucle de sync de §8; bloqueo; `hebra_create_note` y `hebra_append_to_note`; reenvío de las escrituras de los lectores al escritor por `writer.sock`. | 🟢 en tests (transporte en memoria de Hebra, `memory-transport.ts`) · 🟡 en vivo | Tests: nota creada visible en un segundo motor; añadir con edición concurrente produce copia de conflicto con los dos textos; ninguna herramienta llama a mutaciones fuera de D2 (test de la superficie importada). Con procesos `serve` reales: crear y añadir desde un lector, visible en los dos; tras un SIGKILL del escritor, la siguiente escritura del lector toma el bloqueo, y un `serve` nuevo recupera bloqueo y socket huérfanos; socket en 0600; cebos fuera de stderr. En proceso: `conflict_copy` reenviado con su `copyId` y `hebra_status` del escritor visto desde el lector. Sin escritor que responda y con el bloqueo tomado, `busy_other_instance`. |
| **L4** Puesta en marcha con la biblioteca real | Emparejado real, configuración de privados de David, `claude mcp add`, QA de David. | 🟡 tras L2 y L3 | Los 7 puntos de §2 comprobados por David en su biblioteca. |
| **L5** Plataforma propia del dispositivo (opcional) | `agent` en el relé, en Ajustes y en `conflictDevice` para que Hebra diga «Claude». La implementó la sesión de Hebra (`035db7e6`) y el relé, la de Lumbre; hebra-mcp cambió la plataforma que declara (`LINK_PLATFORM` y `deviceLabel`). | ✅ cerrado el 26 sep 2026 | Hebra la muestra; P3 cerrada. `LINK_PLATFORM = 'agent'`, `deviceLabel = 'Claude'` en `serve`/`pair`/`node-port.ts`, con los 68 casos compartidos, `tsc` y `npm test` en verde. |
| **L6** Punto de entrada estable de Hebra (P1) | Hebra exporta `node.ts` o una subruta de `exports` con motor, almacén, transporte, vínculo y derivados; esquema sin `?raw`. La implementa la sesión de Hebra; hebra-mcp cambia su empaquetado para usarlo. | 🔴 sesión de Hebra, en curso desde el 26 sep 2026 | hebra-mcp compila sin alias `$lib` ni plugin de `?raw`, y los casos compartidos siguen en verde. |
| **C1-C6** Conector remoto | Conector remoto de claude.ai en el servidor de Lumbre (D6, D7). Detalle y criterios en §12.8. | C1-C5 con login Lumbre se desplegaron el 28 sep 2026 (Hebra MCP `e36e72a`, broker Lumbre `dfdc34f`); el inicio OAuth público DCR + PKCE llegó al consentimiento. C6 sigue pendiente de QA de David desde Claude. | §12.7. |
| **Después de v1** | Cambiar o borrar adjuntos; purgar un fichero suelto (`files`), crear uno que no sea de texto o reemplazar uno que no sea de texto; borrar carpetas y moverlas fuera de `hebra_jd_move` (mover a un ID entró el 19 oct 2026, D19); más escrituras. | Fuera de v1 (leer adjuntos entró el 30 sep 2026, decisión 7 de D2; crear y renombrar carpetas y añadir adjuntos, el 3 oct 2026, D9; listar los ficheros sueltos y mandarlos a la papelera, el 9 oct 2026, D10; leer su contenido y reemplazar el texto de uno, el 10 oct 2026, D15; crearlos, renombrarlos, moverlos y duplicarlos, el 12 oct 2026, D17) | Nueva decisión de David. |

## 11. Pendiente

- **Peticiones a la sesión de Hebra**, enviadas el 26 sep 2026:
  - Aceptadas: P1 (L6, en curso) y P3 (L5, después de L6); P5, avisar de cambios de contrato.
  - Medidas el 26 sep 2026: P2 exige un cambio en Lumbre (L2a, aceptado y en curso por la sesión de Lumbre); P4 no
    hay rotación (R1); P6 bóveda de pruebas propia en el relé de producción (R6); P7 confirmada por
    David (R9 cerrado).
  - L2 no empieza sin L2a.

## 12. Conector remoto (D6, D7)

Diseño del 26 sep 2026 medido sobre hebra-mcp `5290cd1`, lumbre-mcp `186baec` y lumbre `031031807`.

### 12.1 Transporte

- Subcomando nuevo `serve-http`: Streamable HTTP sin estado, un `McpServer` nuevo por petición. Hasta
  D21 todas las peticiones compartían el mismo `ServerContext`; D21 lo sustituye en la vía remota por
  la selección autenticada de un contexto de cuenta (§12.10). El cuerpo MCP nunca selecciona cuenta.
- En el contenedor corre un único proceso que atiende a todas las sesiones de claude.ai. Hasta D21
  abría un único escritor; con D21 administra un escritor y un aislamiento completos por cuenta
  (§12.10). `writer.sock` y el bloqueo local siguen existiendo en el Mac (§8), donde hay un proceso
  por sesión.
- `serve`, `pair` y `unpair` por stdio no cambian.
- Implementado en C2 (`src/http/`):
  - `POST /mcp` con credencial, que se comprueba antes de leer el cuerpo. `GET` y `DELETE /mcp`
    responden 405, como lumbre-mcp. Nada bajo `/mcp/…`: el token no va nunca en la URL.
  - Tope de cuerpo con 413: el mismo `MAX_MESSAGE_BYTES` de `writer.sock` (§8), lo mayor entre el
    cuerpo máximo de §5 con el peor escape JSON y el base64 de un adjunto de 5 MiB, más 512 KiB.
    Hasta D9 eran 664 KiB; desde D9, 7 514 796 bytes. El borde (`deploy/mcp-hebra-pro.caddy`)
    admite 8 MB, por encima: el corte exacto con 413 es el de la app, y el borde solo para lo
    desmedido.
  - `Host` y `Origin` tienen que ser el host público. Un host de loopback solo vale si la conexión
    viene de loopback (healthcheck, tests).
  - `GET /healthz`: 204 sin cuerpo ni autenticación.
  - Entorno, sin secretos: `HEBRA_MCP_HTTP_PORT` (8787), `HEBRA_MCP_HTTP_LISTEN` (`127.0.0.1`; en
    el contenedor, `0.0.0.0`) y `HEBRA_MCP_PUBLIC_URL` (`https://mcp.hebra.pro`, issuer y base del
    recurso `<origen>/mcp`).
  - Anterior a D21 y D22: si otro proceso vivo tiene `writer.lock`, `serve-http` no arrancaba
    (`writer_lock_held`). Desde D22 el servidor arranca sin abrir ninguna biblioteca y el bloqueo se
    resuelve al abrir cada una (§12.10, "Capacidad sin recuento").
  - Apagado (A1 del audit de robustez, 10 oct 2026): con SIGTERM, primero las escrituras en
    curso dejan de esperar su ronda (`beginShutdown`) y responden ya (`sync: "pending"` donde lo
    llevan; una copia de conflicto que traiga esa ronda no llega a la respuesta ni al registro de
    idempotencia, aunque queda visible en Hebra). Después deja de aceptar conexiones, espera
    hasta 12 s (por encima de los 10 s de espera de ronda, que va dentro de la petición y ya no la
    retiene) a que respondan las peticiones en curso y solo entonces corta lo que quede; después
    cierra el contexto (ronda en vuelo, cola del almacén, SQLite y bloqueo, §8). Antes
    cortaba en el acto: la escritura en cola se guardaba igual, pero su respuesta se perdía y el
    reintento de un append lo duplicaba. Log `serve_http.closed` con `drained` (si no quedó
    ninguna a medias).
  - Logs `http.request` con método, una etiqueta de ruta de un conjunto cerrado y el estado; nunca la
    ruta real, la query, las cabeceras ni el cuerpo.
  - Express entra como dependencia directa (ya lo traía el SDK, misma versión): el router OAuth del
    SDK es de Express. `check:bundle` exime `debug` y `object-inspect`, cuyas referencias al DOM no se
    ejecutan en Node.

### 12.2 Autenticación (D7, revisada el 5 oct 2026)

- Hebra MCP conserva el OAuth público del SDK: issuer `https://mcp.hebra.pro`, recurso
  `https://mcp.hebra.pro/mcp`, scope `hebra:mcp` (y `hebra:read` para una conexión limitada,
  §12.11), CIMD/DCR para Claude y Codex, DCR
  restringido para Mistral Vibe, Fragua y Le Chat, PKCE S256,
  state, códigos de un uso, access de una hora y refresh rotatorio. Un refresh reutilizado
  fuera de la ventana de gracia revoca su familia.
- Caducidad de la familia (decisión del 17 oct 2026, H-dec4/H31 del audit «Lumbre ·
  integración con Hebra»; sustituye a los 30 días absolutos desde la autorización): la de
  su concesión de Lumbre (`expiresAt`), sin tope propio. Lumbre da 30 días al autorizar y
  cada refresh correcto la renueva con `POST /api/integrations/hebra-mcp/renew`
  (`{accessToken}` con el mismo bearer de backchannel), otros 30 días desde la renovación.
  El refresh valida antes su familia (caducada, revocada o con `oauth-revoke-all` no llama
  a `/renew` ni se reactiva) y hace la introspección fresca; después renueva y guarda la
  fecha nueva en la familia (`grant.expiresAt` y su caducidad) en la misma escritura atómica
  que rota el refresh, antes de entregar tokens, porque la introspección siguiente la
  compara exactamente. `{active:false}` corta la familia y da `invalid_grant`: hay que
  volver a dar consentimiento. Red, 5xx, 429 o una respuesta inesperada dan `server_error`
  (500) sin tocar la familia ni `oauth-tokens.json`, y el mismo refresh vale al reintentar.
  El handler de `/token` del SDK no deja fijar cabeceras desde el proveedor, así que el
  `Retry-After` de un 429 de Lumbre se lee pero no llega al cliente. Dos refresh de la misma
  familia se serializan: solo uno renueva. Mientras una renovación está a medio guardar,
  una introspección de `/mcp` que solo discrepa en la fecha da 503 y no corta la familia.
  Si la escritura falla después de renovar, la familia queda con la fecha vieja y la
  introspección siguiente la corta (cerrado ante la duda).
  **Respuesta perdida de una renovación (MCP-02, 20 dic 2026, no se reentrega).** Si la respuesta
  de una renovación se pierde, el reintento con el refresh viejo da `invalid_grant` dentro de los
  30 s (sin revocar) y, pasados, revoca la familia: hay que volver a autorizar. No se reentrega el
  par emitido porque debilita la detección de robo (un refresh robado presentado antes que el
  legítimo dejaría de detectarse, y después recibiría el par vigente). El fallo original no se
  reprodujo con un cliente real. La decisión de cambiarlo es de David.
- El origen de Lumbre es `LUMBRE_APP_ORIGIN` (H36; por defecto `https://app.lumbre.pro`),
  validado como `HEBRA_MCP_PUBLIC_URL`: destino del backchannel y único origen admitido en
  la URL de consentimiento que devuelve `/requests`. Otro origen da 503 sin redirigir.
- Claude conserva su callback exacto `https://claude.ai/api/mcp/auth_callback` y CIMD
  HTTPS en `claude.ai`. Codex admite exclusivamente el CIMD oficial
  `https://chatgpt.com/oauth/codex/client.json` y callbacks HTTP `/callback` en
  `127.0.0.1` o `localhost`, con puerto dinámico válido, sin credenciales, query ni
  fragmento. Solo se relaja el puerto, nunca se equiparan los dos hosts: CIMD conserva
  los hosts admitidos publicados y DCR los solicitados. DCR devuelve clientes fijos
  `hebra-mcp-codex-127`, `hebra-mcp-codex-localhost` o `hebra-mcp-codex-loopback`;
  no almacena registros ilimitados. Los callbacks se validan antes de que el SDK
  normalice URL o redirija errores; el canje del código exige la URI exacta autorizada,
  incluido el puerto. CIMD se descarga sin redirecciones, con timeout de 5 s, límite de
  64 KiB y caché de 5 min/16 entradas. Identificar al cliente nunca concede acceso.
- **Claude Code** (D22) admite exclusivamente el CIMD oficial
  `https://claude.ai/oauth/claude-code-client-metadata` y sus callbacks publicados
  `http://localhost/callback` y `http://127.0.0.1/callback`, con las mismas reglas que Codex:
  puerto dinámico válido, sin credenciales, query ni fragmento, sin equiparar los dos hosts y con
  el canje ligado a la URI exacta. Medido el 4 nov 2026: el servidor lo rechazaba con
  `invalid_client` (`src/oauth/clients.ts:101`, `:236`), antes del login. Es lo que hacía fallar
  `claude mcp add` a cualquier persona nueva.
- **Mistral Vibe** (el CLI de Mistral, decidido el 27 oct 2026: «hazlo como está hecho
  Claude») entra solo por **DCR restringido**, sin CIMD: un registro cuyo `client_name`
  es exactamente `Mistral Vibe` (constante del CLI) y cuyos callbacks son todos nativos
  `http://127.0.0.1[:puerto]/callback` (puerto relajado por RFC 8252, puerto por defecto
  47823, **nunca** `localhost`, sin credenciales, query ni fragmento) se reduce al cliente
  fijo `hebra-mcp-vibe` con redirect `http://127.0.0.1/callback`; el resto de la metadata
  pedida se descarta, como al DCR de Claude. Un registro con ese nombre y callbacks ajenos
  se rechaza entero; un registro loopback sin ese nombre sigue siendo Codex. El
  consentimiento muestra «Mistral Vibe».
- **Le Chat** (la web de Mistral, conector personalizado OAuth 2.1; encargo de David del
  28 oct 2026: «hacerlo compatible también») entra solo por **DCR restringido**, como Vibe:
  un registro cuyo `client_name` es exactamente `mistral-mcp-client` y cuyos `redirect_uris`
  son exactamente `["https://callback.mistral.ai/v1/integrations_auth/oauth2_callback"]`
  (comparación de cadena exacta, sin normalizar ni relajar puerto) se reduce al cliente fijo
  `hebra-mcp-lechat`, llamado `Le Chat`, con ese único redirect; el resto de la metadata
  pedida se descarta. Ese nombre con otro redirect, o ese redirect con otro nombre, se
  rechaza entero. El cliente no se marca `native` (es web, HTTPS). El consentimiento muestra
  «Le Chat».
- `/authorize` reserva una solicitud y pide consentimiento a Lumbre mediante el backchannel
  `/api/integrations/hebra-mcp/requests`. Lumbre usa su login y su sesión web para mostrar
  cliente, biblioteca y alcance. La respuesta aprobada vuelve a
  `/oauth/lumbre/callback`; Hebra canjea la transacción autenticada y solo entonces emite
  su código OAuth. El callback público por sí solo no concede acceso; un `denied` falsificado
  no consume la solicitud pendiente.
- La solicitud y la concesión incluyen `pairedCredentialId`, `syncVaultId` y el
  `opaqueDeviceId` real del dispositivo Blob V2. Lumbre comprueba propietario, bóveda
  activa y la fila exacta `hebraBlobDevices` no revocada, vinculada a esa credencial.
  Hebra compara los tres campos con su emparejado actual al canjear, acceder y refrescar.
  Consulta introspección en Lumbre al canjear y en cada refresh (antes de `/renew`; la
  introspección no renueva nada); en `/mcp` reutiliza en
  memoria, por familia y durante 30 s (`INTROSPECTION_CACHE_MS`), un resultado positivo
  y coherente con la concesión guardada, o hasta el `expiresAt` de la concesión si llega
  antes (decisión D8). El plazo de 30 s se mide también con reloj monotónico: un retroceso
  del reloj de pared no lo prolonga. Nunca se guarda un `active: false`, un desajuste ni un
  error, y una entrada caducada no se alarga si Lumbre no responde. Revocar solo esa fila Blob V2 corta
  el refresh al momento y los access en un máximo de 30 s, aunque sobreviva la credencial
  de emparejado. Desactivar el agente en Ajustes de Hebra tampoco acorta ese plazo: `/mcp` puede
  seguir aceptando el access hasta 30 s, aunque el relé ya rechace la credencial. Es un
  coste aceptado y `INTROSPECTION_CACHE_MS` se queda en 30 s (D24, 7 nov 2026).
- Lumbre devuelve un `accountId` opaco, nunca `users.id`. La concesión upstream no se
  acepta directamente en `/mcp`, ni el token OAuth de Hebra autentica las APIs de Lumbre.
  Access/refresh de ambos clientes quedan como hashes en `oauth-tokens.json` v2; el bearer de la
  concesión vive en el almacén de secretos existente. Los códigos pendientes y las
  concesiones sin familia se limpian o revocan al caducar/reiniciar. La marca de
  promoción se retira solo después de persistir la familia; si el proceso cae antes,
  el siguiente arranque revoca la concesión upstream. Si una familia local desaparece,
  su bearer queda guardado solo para reintentar la revocación upstream al arrancar;
  se borra del almacén de secretos después de que Lumbre confirme la revocación.
- `HEBRA_MCP_BACKCHANNEL_SECRET` es exclusivo de Hebra MCP, distinto del secreto de
  Lumbre MCP. Se envía como Bearer solo por TLS; ausencia o valor inválido impide arrancar
  la autenticación. Los errores de red/introspección rechazan el acceso temporalmente sin
  revocar por ello una familia válida. `active: false` la invalida localmente. La
  recuperación mutable de OAuth ocurre solo después de tomar `writer.lock`, para que
  un segundo proceso rechazado no toque concesiones del escritor.
- `oauth-revoke-all` corta todas las familias locales mediante
  `oauth-revocations-v2.json`. El antiguo `oauth-owner.json` no es puerta de acceso.
  Familias v1 del owner secret no se cargan como v2: Claude debe reconectar. Esta
  transición conserva el emparejado, la clave, la SQLite y las notas. El comando antiguo
  `oauth-set-secret` devuelve un error claro.
- El formato v2 y la revocación local son independientes de la revocación visible en la
  página de Lumbre. Revocar una familia por OAuth corta primero su acceso local y luego
  pide la revocación upstream. Reutilizar un refresh fuera de su margen, podar una familia
  caducada o revocar uno de sus access también retira su bearer local y pide esa revocación.
  Revocar la concesión en Lumbre deja la introspección
  inactiva y cierra la familia en el siguiente refresh o, en `/mcp`, en el primer acceso
  tras caducar la introspección guardada (30 s como máximo); no borra notas ni el dispositivo.
  El cambio de emparejado local, la revocación OAuth de la familia y `oauth-revoke-all` no
  pasan por esa espera: cortan en la petición siguiente.
- Los tests sintéticos comprueban el contrato local. Falta acreditar en producción el
  recorrido real Claude → login Lumbre → consentimiento → lectura → revocación → rechazo.

### 12.3 Secretos

- En Linux sin Secret Service, `@napi-rs/keyring` cae en silencio a keyutils, que no persiste tras
  reiniciar (`node_modules/@napi-rs/keyring/README.md:23-25`). En el contenedor no se usa.
- `FileSecretStore` (`src/secrets/file-secret-store.ts`) implementa la interfaz de `secret-store.ts`:
  un único JSON (`secrets.json`) en 0600, dentro del directorio de datos
  (`src/privacy/data-dir.ts`), que queda en 0700, con escritura atómica (fichero temporal 0600 +
  `fsync` + `rename`). Los permisos se corrigen en cada apertura si los encuentra más abiertos, en
  vez de fallar cerrado.
- Se elige por `HEBRA_MCP_SECRET_STORE=file|keychain` (por defecto `keychain`), leída en `serve`,
  `pair` y `unpair` (`src/server/main.ts`); nunca un fallback automático de uno a otro. La variable
  solo lleva el modo, jamás un secreto, y un valor desconocido falla con un error claro
  (`SecretStoreModeError`, `src/secrets/store-mode.ts`). En modo `file` no se importa
  `@napi-rs/keyring`.
- No se cifra: la SQLite ya está en claro en el mismo volumen.

### 12.4 Emparejado

- El procedimiento de C5, anterior a D21, exige un listener en `127.0.0.1` de la máquina del navegador
  (§7), empareja en el Mac como dispositivo **nuevo** y copia su directorio al volumen. Se conserva como
  antecedente y como vía de recuperación del dispositivo heredado de David, pero no sirve para dar de
  alta otra cuenta en el conector multiusuario.
- D21 añade el emparejado web por cuenta de §12.10, iniciado desde `/authorize` y aprobado en Hebra >
  Ajustes > Sincronización, sin listener en la máquina de la persona ni copia manual del directorio.
- Nunca se copia la identidad del llavero del Mac: serían dos motores con el mismo dispositivo.
- El emparejado web reutiliza el protocolo de Hebra, pero requiere el retorno exacto de Lumbre descrito
  en §12.10. No amplía el CORS del relé.

### 12.5 Despliegue

- Contenedor en el servidor de Lumbre, red externa `edge`, sin puertos publicados y con volumen de estado
  (patrón de lumbre-mcp `deploy/compose.yml`). Imagen `node:24-alpine` fijada por digest y sin root.
- `stop_grace_period: 50s` (10 oct 2026; antes, los 10 s por defecto de Docker). Las esperas van
  una detrás de otra así: primero el drenado de las peticiones en curso (hasta 12 s; la espera de
  ronda de una escritura, 10 s, va DENTRO de su petición y al empezar el apagado se corta, así
  que no se suma), después la ronda en vuelo, que con el relé colgado tarda hasta unos 30 s en
  soltarse, y el vaciado de la cola: 12 + 30 más el vaciado caben en 50. Con 10 s, el SIGKILL
  cortaba respuestas de escrituras ya guardadas.
- `dist/` se compila en el Mac o en Fedora (el servidor no puede clonar el submódulo privado
  `vendor/hebra`) y viaja DENTRO de la imagen, que desde el 8 nov 2026 se despliega por el registro
  propio (`git.dualhand.com`, privado) con `deploy/publicar.sh`, por huella y con vuelta atrás. No se
  publica en un registro público porque lleva código de Hebra.
- Host propio `mcp.hebra.pro` (elegido por David el 26 sep 2026), porque la metadata OAuth va en la raíz
  del host. El sitio Caddy se comprobó operativo el 28 sep 2026.
- Fragmento de Caddy versionado en `deploy/`, con límite de cuerpo, HSTS y `flush_interval -1`.
- Los comandos de mantenimiento van por `compose exec`, nunca por `run`: dentro de un contenedor el PID
  se repite y `writer-lock.ts` tomaría el bloqueo de otro como huérfano.
  Aun así, las órdenes que abren la biblioteca y pueden escribir (`serve` por stdio, ficheros de trabajo, `pair`, `unpair`) toman `control/server.lock` cuando el directorio es la raíz de un `serve-http` (`acquireDataRootGuard`): con el servidor vivo, aunque sea en otro contenedor, salen con un mensaje claro y sin escribir. Un directorio de una sola cuenta en local no cambia.
- `config.json` de privados vive en el volumen; se lee al arrancar y se relee cuando cambia, sin
  reiniciar (M5 de D16, §6.3).

### 12.6 Límites de protección

- Quien tenga root en el servidor, o escape de otro contenedor de ese host, lee y escribe toda la
  biblioteca, incluidas las notas privadas. El filtro de §6.3 solo actúa sobre la salida.
- Revocar en Lumbre la concesión Hebra MCP, su biblioteca o el dispositivo Blob V2 exacto
  invalida el acceso OAuth de Claude mediante introspección, con hasta 30 s de retraso en
  `/mcp` por la caché de §12.2. Retirar la credencial de
  emparejado también invalida la concesión y corta el sync; `oauth-revoke-all` corta
  todas las familias locales.
- Sin rotación de clave (§6.2), retirar el dispositivo no invalida la clave que ya tuvo.
- Se mantienen: sobres del relé cifrados, la app Lumbre sin la clave (volumen y entorno aparte), D2, el
  filtro y los logs cerrados.
- Por medir: si `backup-db.sh` del servidor copia el volumen.

### 12.7 Aceptación

1. Desde claude.ai web, móvil y una sesión en la nube, todas las herramientas de §5
   responden; lo creado, añadido, editado, organizado, mandado a la papelera o restaurado (notas y
   ficheros sueltos), el texto reemplazado de un fichero suelto, las carpetas creadas o renombradas y los adjuntos añadidos aparecen en Hebra.
2. Las notas privadas no llegan por ninguna herramienta.
3. `grep` de las notas-cebo en `docker logs` y en el log de Caddy da 0.
4. `/mcp` sin token responde 401 y `oauth-revoke-all` corta el acceso.
5. La suite stdio sigue en verde.
6. Dos cuentas autenticadas, incluso con los mismos UUID de nota y `operationId`, no cruzan búsquedas,
   lecturas, escrituras, adjuntos, versiones, planes, errores, privados, JDex ni resultados repetidos.
7. Mikel solo puede abrir su biblioteca personal y el contenido compartido para el que tenga membresía,
   permiso del recurso y permiso propio del agente en sus espacios u organizaciones. Compartir un
   espacio u organización con David no permite enumerar, buscar, leer ni modificar la biblioteca
   personal de David.
8. El dispositivo, los access y los refresh existentes de David siguen funcionando sin reemparejar;
   otra identidad no puede adquirir ese vínculo heredado.
9. Retirar una cuenta corta solo sus tokens, dispositivo, contextos y datos; otra cuenta sigue leyendo,
   escribiendo y renovando. Una petición en vuelo, un reinicio o un rollback no reactivan la retirada.

### 12.8 Lotes

| Lote | Qué | Criterio de cierre | Depende de |
|---|---|---|---|
| **C1** Secretos en fichero | `FileSecretStore` y selección explícita en `serve`, `pair` y `unpair`. | Tests: 0600/0700, escritura atómica, `unpair` lo deja vacío, valor corrupto = ausente, en modo fichero no se carga `@napi-rs/keyring`. | — |
| **C2** `serve-http` | Streamable HTTP sin estado: `POST /mcp`, límite de cuerpo, `allowedHosts`, `/healthz`; no arranca sin auth. | Las herramientas de lectura y creación de ese momento por el cliente HTTP del SDK; cebos fuera de stderr; dos `append` concurrentes correctos; suite stdio en verde. | — |
| **C3** OAuth y consentimiento Lumbre | §12.2. | Sin token 401 con `resource_metadata`; vínculo exacto de dispositivo/bóveda, callback y PKCE, código de un uso, refresh/revocación y reconexión tras formato v1. El recorrido real con Claude queda en C6. | C2 y broker Lumbre |
| **C4** Despliegue | Dockerfile, compose, Caddy y runbook para `mcp.hebra.pro`. Toca `/srv/edge`, compartido. | Contenedor sano; `/mcp` sin token 401; metadata PRM/AS accesible; ningún puerto en el host. | C1, C2, C3 |
| **C5** Emparejado remoto | §12.4. | Dispositivo nuevo en Hebra con `opaqueDeviceId` distinto del del Mac; `hebra_status` con `linked: true`. | C4 |
| **C6** QA real | §12.7 en la biblioteca de David. | Aceptación de David. | C5 |
| **C7** Login con Sumego | §12.9 del lado de hebra-mcp, detrás de `HEBRA_MCP_LOGIN_PROVIDER`. | Las pruebas de §12.9 en verde, también la página y el evento de credencial revocada; con `lumbre`, la suite OAuth de hoy sin cambios; `typecheck` y `check:bundle` en verde. Encender `sumego` en producción espera al endpoint de Lumbre y al cliente de Sumego. | C3 |
| **C8** Aislamiento por cuenta | Registro persistente y administrador de contextos de §12.10; selección después de autenticar. | Pruebas negativas de §12.10 con dos cuentas, reinicio, aperturas concurrentes y fallos parciales; ningún dato ni resultado cruza cuentas. | C7 |
| **C9** Emparejado web | Alta por cuenta, retorno acotado de Lumbre, aprobación en Hebra, propiedad y confirmación de títulos. | Replays, navegador distinto, vencimiento, cambio de `sub`, doble alta, cancelación y fallos parciales quedan cerrados sin cuenta activa ni secretos cruzados. | C8 y retorno de Lumbre |
| **C10** Migración y retirada | Vínculo heredado de David y retirada por persona de §12.10. | David conserva access/refresh; retirar A durante cualquier frontera no afecta a B y no se revierte tras reiniciar. | C8, C9 |
| **C11** QA multiusuario | §12.7 con David y Mikel; personal, espacios y organizaciones se verifican por separado. | David conserva su acceso; Mikel empareja la suya y solo ve contenido compartido autorizado; revisión de seguridad y gate del mismo candidato. | C10, relé H-L7 y permisos reales |

| **C12** Acceso sin tope | D22 y §12.10, "Capacidad sin recuento". | Pruebas de capacidad de §12.10 y aceptación real con tres cuentas. | C8, C9, C10 |

C1 y C2 van en paralelo.

### 12.9 Login con Sumego (D20, 21 oct 2026)

Revisa la parte de §12.2 que dice quién identifica a la persona. El resto de §12.2 sigue igual:
OAuth público hacia Claude y Codex, familias, refresh rotatorio, introspección con caché de
30 s, `/renew`, `oauth-revoke-all` y el vínculo exacto `pairedCredentialId`/`syncVaultId`/
`opaqueDeviceId`.

**Interruptor.** `HEBRA_MCP_LOGIN_PROVIDER=lumbre|sumego`, por defecto `lumbre`. Con `lumbre`
todo funciona como en §12.2, y así se puede desplegar el código antes de que exista el cliente en
Sumego. Con `sumego` hacen falta `HEBRA_MCP_OIDC_ISSUER` (defecto `https://id.lumbre.pro`),
`HEBRA_MCP_OIDC_CLIENT_ID` (defecto `hebra-mcp`) y `HEBRA_MCP_OIDC_CLIENT_SECRET` (32–512
caracteres, sin CR/LF, vive en `deploy/.env`). Si falta alguna variable o un valor no es válido,
`serve-http` no arranca; nunca vuelve en silencio a `lumbre`. Los nombres son los de lumbre-mcp.

**Transición de issuer** (SPEC.md §13.6 de Sumego): `HEBRA_MCP_OIDC_ISSUER` solo admite
`https://id.lumbre.pro` o `https://id.sumego.es`, con comparación exacta de la cadena (otro host,
barra final, mayúsculas, puerto, ruta o `http:` no arrancan), y cuál está activo lo decide la
variable. El servidor acepta solo el configurado en discovery, endpoints, `iss` del callback, del
ID token y del `logout_token`; discovery, JWKS y `token_endpoint` no siguen redirecciones y un 3xx
es "no disponible", nunca un corte de la familia. Los dos issuers son el mismo proveedor con los
mismos `sub`, y las familias guardan `sub` y `sid` sin issuer: tras el cambio cada persona sigue
en su identidad y un logout del issuer nuevo alcanza las familias de antes. Las URI de callback,
logout y post-logout no cambian.

**Cliente en Sumego** (lo da de alta la sesión de sumego): `hebra-mcp`, confidencial con
`client_secret_basic`, scopes `openid email`, `redirect_uri` exacta
`https://mcp.hebra.pro/oauth/sumego/callback`, `backchannel_logout_uri`
`https://mcp.hebra.pro/oauth/sumego/backchannel-logout` con `backchannel_logout_session_required`,
sin `initiate_login_uri`.

**Recorrido**:

1. `/authorize` hace las mismas comprobaciones que hoy (redirect, scope, resource, PKCE de Claude,
   cupos, emparejado vigente) y reserva la solicitud pendiente. Genera `state` (32 bytes),
   `nonce` y `code_verifier` propios para Sumego y los guarda solo en esa solicitud, en memoria y
   de un solo uso. Registra la solicitud en Lumbre con el `/api/integrations/hebra-mcp/requests`
   de hoy, al que se añaden `identityProvider: "sumego"` y `sumegoNonceSha256` (sha256 del
   `nonce`, en base64url). Lumbre guarda el nonce con la transacción y responde exactamente
   `{requestId, expiresAt}`, sin `authorizationUrl` ni comprobación del origen público (claves
   exactas; el modo `lumbre` no cambia). Pone la cookie `__Host-hebra_mcp_login` (aleatoria, `HttpOnly`, `Secure`,
   `SameSite=Lax`, `Path=/`, 10 min) y guarda su sha256 en la solicitud. Redirige con 302 al
   `authorization_endpoint` de la discovery con PKCE S256. La discovery y el JWKS se leen de
   `<issuer>/.well-known/openid-configuration`, nunca se copian a mano. La discovery se guarda
   10 min en caché y un fallo se recuerda 30 s, igual que Lumbre. Los scopes son `openid email`:
   Sumego emite refresh a sus clientes propios sin `offline_access` (su SPEC §4.0.1, y lo
   comprueban sus e2e), así que no se pide.
2. `GET /oauth/sumego/callback?code&state&iss`: busca la solicitud por `state`. Exige que la
   cookie sea la suya (comparación en tiempo constante del hash), que no haya caducado y que
   `iss` sea exactamente el issuer (RFC 9207). Con `error=` de Sumego, la solicitud se
   descarta y responde 400 sin redirigir. Canjea el código en el `token_endpoint` con
   `client_secret_basic` y el `code_verifier`. Valida el ID token con `jose`: ES256, JWKS
   remoto en caché, `iss`, `aud` = client_id (y `azp` igual si viene), `exp`, `iat` de 5 min
   como mucho con 60 s de margen, `nonce` igual al de la solicitud, `sub` y `sid` presentes
   (Sumego siempre manda `sid` a hebra-mcp, que lleva `backchannel_logout_session_required`).
   La respuesta tiene que traer también el refresh de Sumego: sin él no hay renovación horaria y
   el login no vale. Ni el ID token ni el refresh se registran en logs; el ID token vive en
   memoria hasta el paso 3 y el refresh, en memoria hasta guardarse cifrado en la familia
   (paso 5). La cookie `__Host-hebra_mcp_login` solo se borra cuando se quema la transacción
   (`state` usado, `iss` o `error=`, canje o ID token que no valen, consentimiento enviado);
   sin la cookie de esa solicitud o con un `state` desconocido no se toca.
3. hebra-mcp muestra su página de consentimiento: un único botón «Permitir», con el nombre del
   cliente (Claude o Codex), el email del ID token y el alcance (`hebra:mcp`, la biblioteca
   emparejada). El `POST` lleva un token de formulario de un uso ligado a la solicitud y a la
   cookie. Es el mismo paso que la página de Lumbre de §12.2, así que no añade ninguno al
   usuario. Si Sumego ya tiene sesión en ese navegador, el recorrido es este clic y nada más.
   La página lleva `Content-Security-Policy: default-src 'none'; form-action 'self'; style-src
   'unsafe-inline'`, `X-Frame-Options: DENY` y `Cache-Control: no-store`. A `form-action` se
   suma la `redirect_uri` exacta de esa solicitud (la de Claude o el loopback de Codex, ya
   validada en `/authorize`): Chrome y Firefox aplican `form-action` también a la redirección
   que sigue al envío del formulario, y solo con `'self'` bloquearían el 302 final al cliente.
   Esta página lleva `Referrer-Policy: same-origin` (cabecera y `<meta>`), no el `no-referrer`
   del resto: con `no-referrer` el navegador manda el POST con `Origin: null` y el filtro de
   Host/Origin de `src/http/app.ts` lo rechaza con 403. La ruta no entra en
   `nullOriginPostPaths`: un POST con `Origin: null` sigue siendo 403. Lumbre acepta el ID token
   hasta `iat` + 5 min (+60 s), así que el «Permitir» vale hasta `iat` + 5 min − 30 s; pasado
   eso (o si el ID token ya llega tarde al callback), página «no disponible» que pide volver a
   conectar desde Claude o Codex, sin canjear nada.
4. Al permitir, hebra-mcp canjea la transacción en Lumbre por backchannel
   (`POST <LUMBRE_APP_ORIGIN>/api/integrations/hebra-mcp/sumego/exchange`, el mismo Bearer
   `HEBRA_MCP_BACKCHANNEL_SECRET`, cuerpo de 16 KiB como máximo) con `{requestId,
   transactionId, idToken, clientId, resource, scope}`. Es la ruta hermana de la de lumbre-mcp
   (`/api/integrations/mcp/sumego/exchange`), con sus mismas reglas. Lumbre valida el ID token
   por su cuenta: ES256 por JWKS, `iss`, `aud` y `azp` iguales a `hebra-mcp`, `exp`, `iat` de
   5 min como mucho con 60 s de margen, y su hash de un solo uso. Exige además que el `nonce`
   sea el de la transacción y que `clientId`, `resource` y `scope` sean los guardados. Toma
   `sub` = `users.id`, comprueba propietario, bóveda activa y fila Blob V2 del vínculo
   guardado con la solicitud, y responde la misma concesión que el `exchange` de hoy (las
   mismas claves y la misma validación, `validGrant`). Así, el secreto de backchannel solo no basta para emitir una
   concesión: hace falta además un ID token fresco de Sumego para esa persona. Desde ese
   momento el código OAuth, el canje, las familias, la introspección y `/renew` siguen el
   camino de hoy.
5. Cada familia guarda el `sub` y el `sid` del ID token (en `oauth-tokens.json`, que pasa a v3,
   con migración que deja `sub`/`sid` a `null` en las familias existentes), y el refresh de
   Sumego CIFRADO con su última renovación (`sumegoRefresh`, `sumegoRenewedAt`). El cifrado es
   AES-256-GCM con una clave aleatoria de 32 bytes que vive en el almacén de secretos existente
   (`hebra-mcp-sumego-refresh-key`); el refresh nunca está en claro en el fichero.

**Renovación horaria con Sumego** (segunda barrera obligatoria: Sumego hace un solo intento de
back-channel logout por cliente, y un 429, un 503 o un fallo de red no se repiten). En cada
refresh de `/token` de una familia con refresh de Sumego, dentro de la cola por familia que ya
serializa los refresh, el orden es:
1. la introspección fresca en Lumbre de §12.2 (si Lumbre ya la revocó, se corta sin llamar a
   Sumego);
2. si han pasado 1 h o más desde la última renovación con Sumego, el grant `refresh_token` en el
   `token_endpoint` con `client_secret_basic`. Un 4xx que no sea 429 (cuenta suspendida, grant
   revocado, refresh ya usado: `400 invalid_grant`) corta la familia como un `active:false` y da
   `invalid_grant`. Red, 5xx, 429 o una respuesta fuera de contrato no cortan nada: `server_error`
   y el mismo refresh vale al reintentar. Va antes de `/renew` para que una sesión cerrada en
   Sumego no alargue 30 días la concesión de Lumbre;
3. `/renew` en Lumbre, como hoy;
4. una sola escritura atómica que rota el refresh de Hebra, guarda la fecha de `/renew` y el
   refresh rotado de Sumego (Sumego rota siempre) con su fecha.

Si Sumego ya rotó y después falla `/renew` o la escritura, el refresh nuevo de Sumego queda en
memoria y el reintento lo usa (sin volver a Sumego, porque la renovación es de hace nada). Si el
proceso cae en ese hueco se pierde: el refresh viejo ya no vale en Sumego y la siguiente
renovación corta la familia (cerrado ante la duda; hay que volver a conectar). Una familia con
refresh de Sumego que no se puede descifrar, o sin cliente de Sumego configurado, también se
corta al tocarle renovar.

Peor caso de exposición si un logout se pierde: el intervalo de renovación (1 h) más la vida del
access token de Hebra (1 h) más la caché de introspección (30 s), unas 2 h. Un access emitido
justo antes de cumplirse la hora vale su hora entera, y la familia solo se corta en el refresh
siguiente, el primero que renueva con Sumego.

**Errores de Lumbre al canjear**: los del contrato de lumbre-mcp. Son `400 invalid_token`,
`unknown_account` o `invalid_request` (un `sub` distinto del dueño da `invalid_token`), `401
{error}` (secreto malo), `403 account_pending`, `account_suspended` o `account_rejected`, `404
transaction_not_found`, `409 token_reused`, `410 pairing_revoked` (emparejado revocado o vínculo
Blob V2 inactivo; no consume el ID token), `413` y `503 sumego_unavailable` (discovery o JWKS de
Sumego caídos). El código puede venir en `code` o en `error`; hebra-mcp lee los dos y decide
por el estado HTTP. Hacia el navegador:
- `400`, `403`, `404` y `409` se muestran como «acceso denegado», sin redirigir.
- `410 pairing_revoked` muestra la página de emparejado revocado (párrafo «Credencial de
  emparejado revocada»).
- `401`, `413`, `503`, red, otro 5xx, 429, otro 410 o una respuesta fuera de contrato se
  muestran como «no disponible», también sin redirigir.

En todos los casos se descarta la solicitud y no se emite código. Un `401` además se registra en
el log, porque significa que el secreto de backchannel no coincide.

**`POST /oauth/sumego/backchannel-logout`** (OIDC Back-Channel Logout 1.0, formulario con
`logout_token`, de servidor a servidor, sin CORS ni cookies). Se valida la firma contra el JWKS
(solo ES256; rechazados `alg: none`, HS*, y un `kid` que no esté en el JWKS), `iss`,
`aud` = client_id, `iat` de hace menos de 10 min con 60 s de margen, `exp` obligatorio, `events`
con `http://schemas.openid.net/event/backchannel-logout`, sin `nonce`, y `sid` o `sub`. El
`logout_token` de un cierre por `sub` (cambio de contraseña, suspensión, «cerrar en todas las
apps», API de administración) no trae `sid`; uno con `sid` solo llega en el logout iniciado por la
app. Si el JWKS falla, el fallo se recuerda 30 s: mientras, no se vuelve a pedir (tampoco por un
`kid` desconocido) y la respuesta es 503. Un `kid` desconocido vuelve a pedir el JWKS como mucho
cada 30 s. El `jti` es de un solo uso: su sha256 se guarda en `oauth-logout-jtis.json`, escrito
de forma atómica, hasta `(min(exp, iat + 10 min) + 60 s)`, el último instante en que el token
aún se acepta con el margen. Con `sid` se revocan las familias con ese `sid` (si también trae
`sub`, solo las suyas). Con solo `sub` se revocan todas las familias de ese `sub`. Revocar es lo
mismo que revocar una familia por OAuth: primero se corta en local y después se pide la
revocación upstream a Lumbre. El logout alcanza también lo que está en vuelo: se descartan las
solicitudes en el consentimiento y los códigos OAuth emitidos y no canjeados de esa identidad
(revocando su concesión upstream, como al caducar), y el `sid`/`sub` cerrado se recuerda el mismo
tiempo que el `jti`. El consentimiento, el canje del código y la creación de la familia (dentro de
su escritura) rechazan una identidad cerrada cuyo ID token sea anterior o igual al `logout_token`
(`iat`); un login posterior no queda bloqueado. El `jti` se apunta después de cortar en local:
si el corte falla, la respuesta es 500. Responde 200 sin cuerpo, o 400 si el token no vale.

Sumego no reintenta, así que un `logout_token` con firma válida nunca consume cupo ni recibe 429,
y no se pierde por un 503 evitable. El cupo es de 60 FALLOS por minuto y dirección (las IPv6 por
/64); con el cupo agotado solo pasa a verificar un token que por su forma podría ser de Sumego
(`alg` ES256 con `kid`, `iss` y `aud` correctos y el evento de logout), y el resto recibe 429. Con
la tabla de 1024 direcciones llena, una nueva expulsa la más antigua. Hay como mucho 8
verificaciones de firma a la vez; las siguientes esperan en una cola de 32 durante 5 s como
mucho, y solo entonces 503. Funciona con cualquier valor del interruptor si hay cliente
configurado. Las familias de antes de v3 (sin `sub`) solo se cortan con `oauth-revoke-all` o al
revocarlas en Lumbre.

**Lo que no cambia hasta D21**: el login nunca entrega la clave de la biblioteca y ni Sumego ni
Lumbre la tienen. D21 sustituye el emparejado manual del conector remoto por el alta web de
§12.10: el servidor obtiene y guarda la clave solo tras la aprobación en Hebra, la comprobación de
propiedad por Lumbre y la confirmación de la persona. Un login por sí solo sigue sin crear una
identidad ni una bóveda.

**Pendiente fuera de hebra-mcp**:
- Las dos piezas de Lumbre: los campos nuevos de `/requests` y `/api/integrations/hebra-mcp/sumego/exchange`.
  Las hace la sesión de Lumbre siguiendo el contrato que cerró con lumbre-mcp el 21 oct 2026.
- El alta del cliente en Sumego, que hace la sesión de sumego.
**Credencial de emparejado revocada** (decisión de la sesión de Lumbre, 21 oct 2026). El cierre
en todas partes por `sub` (`signOutEverywhere`: cerrar todas las sesiones, cambio de contraseña o
back-channel con solo `sub`) **sigue revocando** la credencial de emparejado de hebra-mcp. Motivo:
esa credencial actúa en nombre de la persona sobre su biblioteca, y una credencial robada no puede
sobrevivir al gesto que existe para cortarla. Reemparejar después es el coste asumido. Un logout
por `sid` no toca el emparejado. A cambio, hebra-mcp no se queda caído sin avisar, como el 21 oct
2026 desde las 07:46 UTC:
- Cuando el relé rechaza la credencial (401/403), o Lumbre responde `410
  {"error":"pairing_revoked"}` en `/requests` (con o sin Sumego) o en `sumego/exchange` (con
  `code` además de `error`), hebra-mcp lo anota en el estado (`revoked: true`, que ya existe) y
  emite una vez el evento de log `pairing.revoked`. Un `400` de Lumbre es un cuerpo mal formado,
  no una revocación: sigue siendo «no disponible». Un fallo pasajero es `503` u otro 5xx.
- Con el `410 pairing_revoked` de Lumbre, `/authorize` no responde un 503 JSON. Muestra una página
  HTML que dice que la conexión con la biblioteca se cortó al cerrar sesión en todas partes. En
  `serve` por stdio hay que reemparejar con `hebra-mcp pair` en modo `credential_renewed` (§7,
  `src/pair/pair.ts`), que conserva la identidad y la clave. En `serve-http` se vuelve desde el
  propio conector (§12.10, "Reconectar tras una revocación"), sin operador ni CLI (D22).
- Si solo lo rechaza el relé, sin ese `410`, la causa puede ser un agente desactivado en Hebra, que
  vuelve solo al reactivarlo (D24). La página y `hebra_status` dan entonces `AGENT_REVOKED_REASON`,
  que no pide reemparejar ni reiniciar, y los espacios compartidos dejan de servirse hasta que la
  credencial vuelva a valer (§6.2).
- `hebra_status` devuelve el motivo que toca, en `revokedReason`, junto a `revoked: true`.
- `/healthz` sigue respondiendo 204, porque el proceso está sano.

**Pruebas** (sintéticas, sin red): discovery y JWKS falsos con claves ES256 generadas en el
test. Cubren:
- ID token con `aud`, `iss`, `nonce` o `exp` malos, firma HS256 y `alg: none`.
- `state` sin cookie o con la cookie de otra solicitud, `iss` ausente o distinto, y reutilizar
  el `state`.
- El token de formulario del consentimiento, de un uso.
- `logout_token` con `nonce`, sin `events`, con `jti` repetido, por `sid` y por `sub`.
- Que el `jti` no se consuma si falla el corte.
- Con el interruptor en `lumbre`, el recorrido de §12.2 sin cambios.
- Que ningún log contenga `code`, ID token, `logout_token` ni el secreto del cliente.

### 12.10 Conector remoto multiusuario (D21, 3 nov 2026)

Esta sección sustituye para `serve-http` el contexto, el emparejado y el vínculo únicos de
§§12.1, 12.4 y 12.9. `serve`, `pair`, `unpair` y los ficheros de trabajo locales conservan su
contrato. La implementación no se considera terminada hasta superar la aceptación negativa entre
cuentas y la de capacidad de este apartado. D22 sustituye el dimensionado con dos cuentas.

#### Identidad, vínculo y selección de contexto

Una petición personal pertenece a un único `sub` validado por Sumego y a un único vínculo exacto
confirmado por Lumbre: `pairedCredentialId`, `syncVaultId` y `opaqueDeviceId`. Los cuatro valores
forman la autoridad de la petición. El email es presentación; `clientId`, cabeceras, parámetros de
URL y argumentos MCP no eligen cuenta ni biblioteca.

La familia OAuth guarda el `sub` y el vínculo con el que se emitió. La verificación del access
transporta esa identidad autenticada hasta el selector de contexto. Solo después de validar el
token se resuelve la cuenta y se crea el `McpServer` de la petición. Toda emisión, canje, refresh,
introspección y `/renew` exige que el vínculo siga perteneciendo al mismo `sub`; cambiar un campo,
un dispositivo o una bóveda corta la familia. Una herramienta no puede cambiar de cuenta durante
su ejecución.

Cada cuenta tiene una raíz opaca derivada de una identidad validada, no de datos elegidos por el
cliente. Bajo ella viven su SQLite, blobs, secretos, configuración de privados, registro de
operaciones y planes, escritor, bloqueo, sync, estado de revocación y `AgentSpaceManager`. No se
cambia una variable global de directorio entre peticiones ni se comparte un `SecretStore` de
biblioteca. La apertura y las escrituras de secretos se serializan por cuenta; publicar una
identidad nueva es atómico. Ningún recuento niega el acceso a una persona admitida (D22, "Capacidad
sin recuento"). El apagado deja de adquirir contextos, drena todos los adquiridos, incluidos sus
espacios, y cierra cada escritor y sync.

Lo global no vive en los secretos de una persona: bearers de Lumbre de todas las cuentas, sus
pendientes y la clave de refresh de Sumego salen del `secrets.json` de `legacy-root` a
`control/secrets.json`, con una migración repetible que no toca sus valores. `PairingRevocation` es
por cuenta: una credencial revocada de una persona no cambia el estado de otra.

Una cuenta sin `config.json` no tiene carpetas ni etiquetas privadas. Las cuentas remotas no tienen
aún una forma propia de fijarlas: es un límite declarado, no un permiso.

La biblioteca personal de una cuenta nunca se obtiene por pertenecer a un espacio u organización.
Los espacios se resuelven desde esa cuenta y requieren, además de la membresía, la concesión del
recurso y el permiso propio de su agente. Un permiso compartido no habilita otro espacio ni una
biblioteca personal. El camino compartido conserva las dos comprobaciones por herramienta de §14;
sin relé H-L7 o sin permiso, falla cerrado sin afectar a la biblioteca personal.

#### Capacidad sin recuento (D22)

**Regla.** Estar conectado no consume memoria, CPU ni relé. Una biblioteca o un espacio se abren
porque llega una petición que los usa y se cierran porque su uso terminó, sin que otra persona
intervenga. No existe un máximo de cuentas, contextos ni espacios abiertos.

**Ciclo de vida.** Cada cuenta y cada espacio tienen un solo estado a la vez: `cerrado`, `abriendo`,
`abierto` o `cerrando`.

- Una petición en `cerrado` lo pasa a `abriendo`; las demás peticiones de ese recurso esperan a la
  misma apertura.
- Una petición en `cerrando` espera a que termine el cierre y abre de nuevo. Nunca hay dos instancias
  sobre el mismo directorio, tampoco en el mismo proceso. El bloqueo entre procesos no cubre este
  caso, porque comparte PID: lo cubre esta máquina de estados.
- Ninguna espera de una apertura o un cierre en curso es ilimitada: a los `HEBRA_MCP_OPEN_WAIT_MS`
  más 5 s de margen (tope de seguridad; las esperas con plazo propio, memoria y `writer.lock`, acaban
  antes y dan su motivo), la petición recibe 503 `open_failed` con `Retry-After`. La apertura o el
  cierre siguen en segundo plano y la persona vuelve a entrar en cuanto terminan, sin reiniciar. El
  mismo plazo rige para los espacios: `AccountContexts` lo pasa con `configure` y, en `stdio`, que no
  lo llama, rige el valor por defecto (20 s).
- Un cierre que falla no devuelve el recurso a `cerrado`: sin saber si soltó el directorio, abrir
  otra instancia podría dejar dos. Queda en `cerrando` y se reintenta solo, con espera de 1 s que se
  duplica hasta 30 s y sin límite de intentos. Mientras tanto, quien pide ese recurso recibe 503
  `open_failed` con `Retry-After`, y entra en cuanto un intento cierra, sin reiniciar y sin afectar a
  otras cuentas.
- `abierto` se cierra cuando lleva `HEBRA_MCP_CONTEXT_IDLE_MS` (120 s por defecto) sin peticiones en
  curso. No se cierra un escritor con peticiones en curso.
- Una cuenta retirada se cierra en cuanto termina lo que tenga en curso. Una revocada no (D24):
  sigue abierta mientras se use, sirviendo solo su biblioteca personal, para que su runner reintente
  con espera creciente, y se cierra por inactividad como cualquier otra. Reabrirla en cada petición
  sería una ronda contra el relé por llamada.
- Un espacio se cierra por su propio uso, sin esperar a la cuenta. Un espacio denegado se cierra, sin
  dejar su puerto abierto.

**Sync.**

- Al abrir: una ronda, y las lecturas esperan como mucho 10 s (§8), también en la biblioteca
  personal, que hoy no espera. Si no termina a tiempo, responde lo local y lo dice en `hebra_status`.
- Mientras está abierto: una ronda cada 30 s y una tras cada escritura (§8).
- Al cerrar: si quedan subidas pendientes, se intenta una ronda. Si falla, la cuenta o el espacio
  queda en una lista durable de subidas pendientes.
- Un único barrido global, cada 60 s, reintenta esa lista, las retiradas pendientes y los diarios de
  alta caducados. Sin nada pendiente, no hace ninguna petición.

**Lista de subidas pendientes.** Vive en `control/pending-uploads-v1.json` (0600, publicada con un
temporal y `rename`). Cada entrada guarda el id opaco de la cuenta, su generación, el `spaceId` del
espacio (`null` si es la biblioteca personal) y `blocked`, que dice que reintentar no sirve hasta que
cambie algo (cliente desfasado, credencial revocada). No guarda títulos, `sub`, email ni credenciales.
Un fichero ilegible no impide arrancar: se trata como vacío y se registra; las escrituras siguen en
cada SQLite y suben al volver a abrirla. Los temporales que deje un corte se borran al abrir la lista.

La anotación de una biblioteca la hace la primera escritura tras abrirla (en `afterWrite`, tras confirmar en SQLite). Si el proceso muere entre una cosa y otra (una ventana de milisegundos), la escritura sigue en la SQLite: al abrir como escritor, `LibraryInstance` mira las subidas sin hacer y, si las hay, anota la biblioteca antes de arrancar la ronda (MCR-02), para que otra muerte antes de subirlas no las deje sin nombrar. Con la cuenta sin abrir de nuevo no hay quien las suba: es el límite que se acepta, porque anotar en `writeExclusive`, antes de escribir, también anotaría turnos que no escriben (lecturas con guardia, vistas previas, el mantenimiento al abrir y el cierre) y rompe «sin escribir no se anota» (`forward.office-source`, `pending-sweep`, `pending-uploads`): la anotación de más se limpia sola, pero esos turnos dejarían la lista tocada sin haber escrito nada.

- El barrido recorre las entradas de una en una, a propósito: abrir una biblioteca cuesta memoria y
  el barrido no compite con las peticiones por ella. Cada elemento tiene 90 s; pasado el plazo se
  sigue con el siguiente y ese no se repite hasta que termine.
- Tras un fallo, cada entrada y cada diario de alta esperan 2 min, el doble con cada fallo seguido,
  hasta 30 min. La espera vive en memoria: un reinicio reintenta todo de inmediato. Un relé caído
  no abre una biblioteca por minuto.
- Una entrada bloqueada se reintenta una vez por arranque y generación. Una entrada de una cuenta
  retirada o de un espacio denegado se descarta sin abrir nada. Una renovación pasa la entrada a la
  generación nueva, desbloqueada y sin espera.
- Lo que no llegó a subirse se reintenta abriendo el contexto por la vía normal, y quien lo abre es
  quien lo cierra. Lo que sube sale de la lista; lo que no, se conserva.

**Memoria real, no recuento.** Antes de abrir, y antes de que cada llamada de herramienta empiece a
ejecutarse, se mira la memoria en uso del contenedor frente a `HEBRA_MCP_MEMORY_HIGH_WATER` (80 %
de su límite por defecto).

- Cada apertura y cada llamada en curso apartan memoria mientras duran, porque la lectura del
  contenedor aún no ve lo que están gastando. Una apertura aparta 8 MiB (el pico medido al abrir un
  contexto es de unos 6 MiB, 6 nov 2026). Cada llamada de herramienta aparta una cantidad fija,
  8 MiB, sea cual sea la biblioteca o el espacio al que va y sin contar sus notas, porque su coste
  ya depende de las notas que toca, no de la biblioteca: cada herramienta carga en el filtro de
  privados solo las suyas (§6.3, «Qué carga el filtro de cada llamada»). Antes de eso eran unos
  3,5 KB por nota de la biblioteca (unos 100 MiB con 30 000 notas, medido el 6 nov 2026), con un
  `COUNT(*)` por destino. Una petición sin llamadas (`initialize`, `tools/list`) no aparta nada. Ese
  tamaño sale de una sola función (`requestReserveBytes`, `src/accounts/capacity.ts`).
  Dos herramientas pueden recorrer la biblioteca entera en una llamada, en TIEMPO: `hebra_grep`
  con un patrón raro o sin prefiltro y `hebra_replace_in_notes` al simular sin `ids` (§6.3, «Las
  que recorren la biblioteca en una llamada»). Su memoria no crece con eso: sueltan del filtro lo
  ya decidido y en él nunca hay más de un tramo de `hebra_grep` (2 048 notas como mucho, más un
  lote de 64) o un lote de la simulación (500), y desde M2 (6 nov 2026) leen las filas de las
  notas vivas por páginas de 512 en vez de todas de una vez. Medido a 30 000 notas (6 nov 2026,
  heap vivo máximo): `hebra_grep` con un patrón que no está en ninguna nota, 2,4 MiB (antes de M2,
  13,5 MiB, unos 5 MiB más de lo apartado); la simulación sobre la biblioteca entera, 0,9 MiB
  (antes, 5,6). Las dos quedan dentro de los 8 MiB que aparta la llamada, con margen.
- **Por llamada, no por petición** (H1 de la revisión de seguridad del 6 nov 2026). Un lote
  JSON-RPC con más de 100 mensajes (`MAX_BATCH_SIZE` del SDK, que no ejecutaría ninguno) recibe 400
  antes de abrir el contexto ni pedir turno. En una petición con llamadas, después de abrir su
  biblioteca y sus espacios se aparta la memoria de UNA, para que una petición que no cabe reciba el
  503 antes de empezar; esa reserva la usa la primera herramienta que se ejecute. Cada una de las
  demás aparta la suya cuando empieza a ejecutarse y la suelta al terminar, también si lanza. Lo que
  ninguna herramienta llegó a usar (el SDK rechazó la llamada antes) se suelta con la petición. Así
  un lote de 100 llamadas lentas entra de una en una según quepa, no aparta 800 MiB de golpe.
- Se entra si lo medido más lo apartado, con lo propio, no pasa de `HEBRA_MCP_MEMORY_HIGH_WATER`.
  La excepción es una reserva de una sola unidad (una llamada o una apertura) que llega sin nada
  apartado en curso: entra con que lo medido esté por debajo, para no esperar para siempre con el
  margen ocupado por lo medido. Nunca deja entrar más de una unidad: con una dentro, la siguiente ya
  tiene que caber.
- Si el cliente se va mientras una llamada espera turno, esa llamada sale de la cola sin apartar
  nada y no se ejecuta. Una herramienta que ya corre sigue hasta acabar aunque el cliente se vaya, y
  suelta lo suyo al terminar. El apagado saca a quien espera (`contexts_closed`).
- Por encima, se cierran antes los contextos sin peticiones en curso ni subidas pendientes, aunque no
  hayan agotado su espera. Solo acorta esa espera: no afecta a quien tiene una petición en curso.
- Si no basta, la apertura o la llamada espera hasta `HEBRA_MCP_OPEN_WAIT_MS` (20 s por defecto) su
  **turno, que rota por cuenta**: lo tiene la cuenta que lleva más tiempo sin entrar y, dentro de
  cada cuenta, se respeta el orden de llegada. Las aperturas de una cuenta (su biblioteca o sus
  espacios) van en el turno de esa cuenta, así que no quedan detrás de las llamadas de otra. Una
  cuenta con muchas esperas no retrasa a otra más de una plaza: si la cuenta A tiene 50 llamadas
  esperando y llega la B con una, la de B entra en el siguiente hueco que se libere. No hay tope por
  cuenta (D22): una cuenta sola usa todo lo que quepa; el turno solo decide el orden cuando varias
  esperan. Nadie adelanta a quien tiene el turno: si su reserva no cabe, esperan todos. Una cuenta
  sin esperas ni nada apartado deja de tener turno, pero se recuerda cuándo entró por última vez y,
  si vuelve, lo recupera: un cliente MCP normal espera cada respuesta antes de mandar la siguiente
  llamada, así que entre dos llamadas no tiene nada en curso, y si volviera como recién llegada
  ganaría siempre (revisión de seguridad del 6 nov 2026: dos cuentas así se llevaban 2 652 plazas
  frente a 6 de una con cinco llamadas en paralelo, cuyas esperas acababan en 503). Ese recuerdo se
  poda al guardarlo: se quitan los de antes de la última entrada más antigua de las cuentas que
  siguen con turno, y todos si no queda ninguna. Podar uno no cambia el orden frente a las que
  siguen (con él o sin él, esa cuenta lleva más sin entrar y va antes); frente a una que aún no ha
  entrado nunca, decide el orden de llegada. Queda como mucho uno por cuenta, y solo de las que
  entraron después de la entrada más antigua de alguna cuenta con turno. Quien ya tiene su
  contexto abierto no espera a abrirlo, pero sus llamadas sí esperan su turno de memoria.
- **El sync al abrir no crece con las bibliotecas abiertas.** Medido el 6 nov 2026: una primera
  descarga de 5 000 notas sube +38 MiB y cinco a la vez, +152 MiB. Por eso las rondas de sync
  (`SyncRunner.execute`, incluida la ronda final de `close_round`) pasan por un semáforo FIFO de
  PROCESO, 2 simultáneas por defecto (`HEBRA_MCP_SYNC_CONCURRENCY`, entero >= 1; uno inválido
  impide arrancar), y las descargas de adjuntos comparten un único tope de 4 en todo el proceso.
  Ambos topes reparten el turno POR CUENTA (B4, 6 nov 2026): al liberarse una plaza la recibe la
  cuenta con peticiones en espera que lleva más tiempo sin turno, y dentro de cada cuenta rige el
  orden de llegada, de modo que una cuenta con muchas rondas o descargas no retrasa a otra más de
  un turno, con el mismo recuerdo de la última entrada y la misma poda que la compuerta de memoria.
  La clave de cuenta es opaca: un hash del id interno de la cuenta en el registro (nunca el `sub` ni
  el email) que calcula `serve-http` al abrir el contexto y pasa a su biblioteca personal y a todos
  sus espacios, sea cual sea el directorio en que vivan; no se deduce de la ruta, que separaba de
  sus espacios una instalación legacy cuya raíz colgara de un directorio llamado `spaces`.
  `default` en stdio. Una descarga en retroceso por 429 no
  ocupa plaza. Una ronda no puede retener su plaza para siempre: el transporte HTTP del
  motor (`vendor/hebra`, `HttpLibraryTransport`) corta toda petición de registros a los 30 s sin
  recibir nada y a los 15 min en total, y la de Blob V2 a los 15 min por objeto (60 s las de
  control); la ronda acaba con `timeout` y el runner suelta la plaza
  (`test/sync/request-timeout.node.test.ts`). El límite que queda es el peor caso de un relé
  que gotea datos: hasta 15 min por petición. hebra-mcp no añade un plazo propio por encima, porque
  uno más corto cortaría las descargas grandes que el motor sí admite.
  Una ronda que espera turno cuenta dentro de la espera de `whenReady` (10 s): si caduca, la
  herramienta responde con lo local y `hebra_status` no da aún `lastSyncAt`. Una ronda en cola de
  un contexto que se cierra sale de la cola sin ejecutarse ni coger el turno. En `serve` por stdio
  hay un solo runner y no cambia nada visible.
- Al agotar la espera: 503 con `Retry-After` y motivo `capacity_wait_timeout`, sin distinguir quién
  conectó antes. Eso vale para la apertura y para la primera llamada de la petición, que esperan
  antes de responder. Las demás llamadas de un lote esperan con la respuesta ya en marcha: si una
  agota su espera, esa herramienta falla (`isError`, con el texto `capacity_wait_timeout`) y las
  demás del lote siguen; el log dice `mcp.unavailable` con `scope: "call"`.
- Límite conocido: una herramienta que abre un espacio que no se preparó antes (un espacio que falló
  al prepararse, o más de los cuatro que se preparan por petición) pide esa apertura con su petición
  ya dentro, y espera en el turno de su cuenta. Si no llega a caber antes de su plazo, la apertura
  acaba como un error de esa herramienta, no en un bloqueo sin fin.
- `/mcp` registra el motivo de cada 503 (`capacity_wait_timeout`, `open_failed`, `lock_held`), sin
  `sub`, email ni títulos.
- `mem_limit` del contenedor sigue existiendo como barrera de la máquina compartida. Su valor sale de
  la medición de aceptación. Para más capacidad se sube ese límite o se añade máquina; ningún cambio
  de código cuenta personas.

**Eventos de log.** Ninguno lleva `sub`, email, títulos ni credenciales.

| Evento | Cuándo |
|---|---|
| `pending_sweep.round` | Una pasada del barrido que hizo algo; lleva los recuentos (`uploaded`, `kept`, `dropped`, `skipped`, retiradas y diarios). En reposo no sale nada |
| `pending_sweep.element` | Un elemento del barrido falló, con `code` |
| `pending_sweep.dropped` | El barrido olvidó las subidas pendientes de una biblioteca (MCR-03), con `reason` (`space_revoked`: el espacio ya no es de la persona; `account_inactive`: la cuenta se retiró) y `scope` (`personal` o `space`). Sin ids de cuenta ni de espacio. Lo escrito en local no se borra: solo deja de subirse |
| `pending_uploads.read` | `pending-uploads-v1.json` es ilegible o inválido (`result: invalid`) y se trata como vacío |
| `pending_uploads.write` | No se pudo guardar la lista (`result: failed`); se reintenta en el barrido siguiente |
| `sync.close_round` | La ronda final al cerrar un contexto con subidas pendientes: `result` (`skipped`, `timeout` o el de la ronda) y `pending` |
| `contexts.close_failed` | Falló un intento de cierre de una cuenta o un espacio (`resource`, `attempt`) |
| `contexts.close_recovered` | Un reintento cerró lo que había fallado (`attempts`) |
| `contexts.close_stuck` | El cierre sigue fallando en el intento 10 (unos 3 min) y cada 10 después. Es el que pide mirar al operador: se quita la causa (disco lleno o de solo lectura, directorio desmontado) y el siguiente reintento lo recoge |

**Apagado.** Al recibir la señal, el servidor deja de adquirir contextos y drena las peticiones en curso
hasta 12 s; cada contexto hace su ronda final de hasta 5 s; y el cierre del sync espera a la ronda en
vuelo hasta 30 s. 12 + 5 + 30 = 47 s de los 50 s de `stop_grace_period` de `deploy/compose.yml`. Lo que
no suba queda en su SQLite y en la lista de pendientes, y el barrido lo recoge al arrancar.

**Bloqueos tras una caída.** Al arrancar, `serve-http` toma `control/server.lock` y genera un
identificador de arranque (`serverBootId`), que lleva cada `writer.lock` que se tome bajo la raíz.
Un `PID` no sirve de prueba: en el contenedor el servidor es siempre el mismo PID, y otro servidor
sobre el mismo volumen en un segundo contenedor también lo es en el suyo.

- `server.lock` es una transacción `BEGIN EXCLUSIVE` de SQLite abierta sobre el fichero mientras el
  proceso viva. La mantiene el kernel y la suelta con la muerte del proceso, sea cual sea (SIGKILL,
  OOM), también si el otro servidor está en otro contenedor. Un segundo `serve-http` sobre la misma
  raíz no arranca. No guarda datos: se queda en disco, vacío, y no se borra.
- `control-secrets-rollback` toma el mismo bloqueo y se niega con `control_secrets_busy` si otro
  proceso lo tiene.
- `classifyWriterLock` decide por ese identificador: un `writer.lock` de un arranque anterior del
  servidor está obsoleto aunque repita PID, y se limpia al abrir o retirar esa cuenta. Uno del arranque
  actual es del ciclo de vida y no se le quita. Si lo tiene otro proceso vivo (una orden por
  `compose exec`), la apertura espera como en el punto anterior y responde `lock_held`.
- Una retirada interrumpida termina tras un reinicio aunque el PID sea el mismo.

**OAuth.** Se retiran los rechazos por recuento:

| Hoy | Desde D22 |
|---|---|
| 32 familias en total y 8 por cuenta, con rechazo | Sin máximo. Cada familia exige login y canje en Lumbre y caduca a los 30 días sin uso. Crear familias tiene un ritmo por `sub` (20 por hora): solo frena a esa persona, con 429 y `Retry-After` |
| 64 solicitudes pendientes, 4 por IP y 16 por cliente, con 429 | Antes del callback de Sumego, si una IP pasa de 32 o el total de 4 096, cae la más antigua de esa IP o del total, en vez de rechazar la nueva. Desde el callback, una solicitud ya autenticada no la expulsa una anónima |
| 64 códigos | Sin máximo: caducan a los 60 s y exigen persona autenticada |
| Limitadores del SDK por IP en `/authorize`, `/token`, `/revoke`, `/register` | Cuentan solo los fallos. Un refresh o login correcto no gasta cupo, aunque varias personas salgan de la misma IP |
| Catálogo de espacios con `.max(1000)` | Limitado por bytes de respuesta, no por número de espacios |

**Fuera de este servidor** (decisiones de David en
hebra://note/23bf2e3f-74f1-45f3-afb7-eb3959acaef3). Todas las cuentas salen a Lumbre desde una misma
IP, así que un límite por IP puede negar acceso igual que uno propio:

- Relé y `/exchange`: el límite por IP cuenta solo las credenciales fallidas; las válidas cuentan por
  token y por cuenta. Lo implementa Lumbre. Es requisito para la aceptación de capacidad.
- El tope propuesto de 8 espacios por persona y dispositivo en Hebra se quita.
- Se mantienen las 5 organizaciones creadas por cuenta en Sumego: limita cuántas crea una persona, no
  a cuáles pertenece ni a qué accede.
- `PUT agent-access` admite como mucho 10 concesiones por petición, en un espacio
  (`body.grants.length > 10` en Lumbre): limita a cuántos agentes concede una persona en ese espacio,
  no cuántos espacios abre. No niega el acceso de una persona a sus espacios. David aún no ha decidido
  si se mantiene.

**Límites aceptados.**

- `/authorize` anónimo guarda como mucho 4 096 solicitudes pendientes en memoria (32 por IP, con las
  IPv6 contadas por /64), y al llenarse cae la más antigua. Quien rote entre redes IPv6 /64 puede
  expulsar una solicitud legítima todavía en curso; la persona repite la conexión.
- El ritmo de 20 familias por hora y `sub` vive en memoria: un reinicio lo pone a cero.
- Un espacio cuyo acceso se revoca deja su marca `access-denied` y se cierra, pero su copia
  descifrada sigue en el directorio de la cuenta hasta que se retire esa cuenta.

**Reconectar tras una revocación.** Una persona activa cuya credencial está revocada o rechazada no
necesita operador. Tras el login de Sumego, `/authorize` empieza un alta de renovación para ese mismo
`sub`, con las mismas garantías que un alta nueva: aprobación en Hebra, concesión de propiedad del
vínculo y títulos. Con la misma bóveda conserva la raíz, la identidad y la clave
(`credential_renewed`, §7), y publica vínculo y generación nueva de forma atómica. Si la bóveda es
otra, la página lo dice y confirmar retira la cuenta anterior por el camino normal antes de dar de
alta la nueva. Un agente reactivado en Hebra vuelve a funcionar sin reiniciar ni otro login (D24): si
la cuenta tiene el contexto abierto, en el siguiente reintento de su runner; si estaba cerrada, en la
primera ronda de su siguiente apertura.

**Agente desactivado.** Lumbre responde 401 `credential_revoked` igual a una credencial revocada y a
un agente desactivado, a propósito, y hebra-mcp no los distingue.

- Un 404 de `PUT agent-device-key` no significa agente desactivado: es espacios apagados en Lumbre,
  credencial no encontrada o una carrera con la desactivación. El alta sigue sin clave de agente y
  los espacios la registran al usarse.
- Si el 401 llega al registrar la clave de agente tras canjear una renovación, el canje ya rotó los tokens de la credencial que
  sobrevive: se guardan los nuevos, sin revocarla ni borrar nada, y el login falla con
  `agent_rejected`. Al reactivar el agente en Hebra, la cuenta vuelve sin otro login.
- La marca de revocado de una credencial se limpia con una ronda de sync correcta de su runner o con
  un GET de lectura correcto al hacer login, que además hace reintentar ya al runner abierto que siga
  revocado (D24). No hace falta renovar ni reiniciar.
- Mientras la marca siga puesta, la cuenta no sirve ningún espacio compartido, tampoco al reabrir un
  contexto que se cerró por inactividad: su runner nuevo aún no ha hablado con el relé, y hasta que
  una ronda correcta pruebe que la credencial vale los espacios responden `space_access_denied` sin
  red. Esa ronda es la primera de la apertura, así que la cuenta no se queda revocada para siempre.
  Revocar o recuperar una cuenta nunca cambia el estado de otra (D24).

**Alta sin atascos.**

- Un código rechazado o un intento abandonado no bloquea los logins siguientes de ese `sub`.
- El alta avisa antes de empezar de lo que necesita: Hebra instalada con esa cuenta y el código de
  recuperación exportado en el dispositivo que aprueba (R9, que sigue vigente para cada persona nueva).
- La cookie de Lumbre de otra cuenta en el mismo navegador se detecta antes de pedir la aprobación, no
  después, y la página nombra la cuenta que va a conectar.
- Como mucho 5 códigos rechazados por transacción y 10 por hora por `sub`: al llegar a cualquiera de
  los dos la transacción termina (`too_many_codes`), y con el tope por `sub` ya alcanzado no se vuelve
  a gastar un canje. Un 429 de `/exchange` no cuenta como rechazo y conserva la transacción, que sigue
  esperando el código con la espera que indica Lumbre.
  También cuenta el código válido de una cuenta de Lumbre distinta (`wrong_lumbre_account`).
- Tras el primer código rechazado de una transacción, la página puente (`/lumbre/connect`) no envía
  el código sola: pide un clic. Así una página hostil que renavegue esa ventana solo puede causar un
  rechazo por transacción y no puede cerrar la de la persona ni bloquear sus altas. Las páginas del
  emparejado llevan `Cross-Origin-Opener-Policy: same-origin`; el flujo no usa `window.opener`.
- Si la biblioteca nueva es otra bóveda distinta de la conectada y la copia anterior tiene escrituras
  sin subir (o no se ha podido comprobar), confirmar exige marcar la casilla `accept_loss`; sin ella
  responde `loss_unconfirmed` y no se retira nada.
- Con el legado sin reclamar, un `sub` nuevo empieza su propia alta en vez de probar el vínculo heredado.
- Confirmar deja la cuenta lista, y la primera llamada abre su contexto (sustituye a "abre el
  contexto" de "Alta y emparejado web").

**Identidad del servidor hacia Lumbre.** Las peticiones de una cuenta a Lumbre (`/exchange`, relé,
espacios y el resto de su API) llevan `X-Hebra-Mcp-Backchannel` (el secreto de
`HEBRA_MCP_BACKCHANNEL_SECRET`) y `X-Hebra-Mcp-Subject` (el `sub` de esa cuenta en minúsculas), para que
Lumbre reparta sus límites por persona y no por la IP única del conector. Solo las pone
`src/oauth/lumbre-identity.ts`.

- Solo con un `sub` en la forma que valida Lumbre (UUID en minúsculas, `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`). Con otro, como el `__legacy_unclaimed__` de un vínculo heredado sin reclamar, no viaja ninguna de las dos.
- Solo al origen exacto de `LUMBRE_APP_ORIGIN`: a cualquier otro no viaja ninguna de las dos, y las que
  traiga el llamador se descartan.
- Con `redirect: 'error'`: ninguna redirección puede llevar el secreto a otro origen.
- Sin `sub` conocido, sin secreto, o en `stdio`, no se envía nada.
- Ni el secreto ni el `sub` entran en logs ni en mensajes de error.

#### Organizaciones (D22)

Definición de la suite: hebra://note/23bf2e3f-74f1-45f3-afb7-eb3959acaef3. Una organización no guarda
contenido ni es un selector: el contenido se elige siempre por `spaceId`, o `personal` por defecto.

- `hebra_list_spaces` añade a cada espacio su organización (`orgId` derivado de Hebra o `null`, y su
  nombre) y si este agente tiene permiso. Lista los que vería su persona. Un restringido del que no
  es miembro no sale.
- Una herramienta nueva de solo lectura lista las organizaciones de la persona con sus miembros.
- Un 429 de Lumbre en el catálogo o en el registro de la clave no es una denegación: la herramienta responde `space_unavailable` con `reason: rate_limited` y `retryAfterSeconds` (el `Retry-After` de Lumbre en segundos, o 5). No se guarda ni marca nada: la siguiente llamada vuelve a preguntar al relé.
- Abrir un espacio con concesión (27 nov 2026, tarea de Lumbre 48e8e6f6): `granted: true` dice que el catálogo trae la concesión, no que el espacio ya abra. Abrirlo abre además la clave sellada para el agente y lo da de alta en la bóveda del espacio (`POST …/blob-v2/vaults/{id}/devices`). Si el sobre no abre con su privada, `space_key_unreadable`. Si el alta recibe 507 `quota_exceeded` (hoy, `SPACE_MAX_ACTIVE_DEVICES_PER_MEMBER` del relé: 10 dispositivos activos por miembro y espacio), `space_quota_exceeded`. Sin red, plazo agotado, 5xx o 429 en el alta, `space_unavailable` con `reason: relay_unavailable` o `rate_limited` y `retryAfterSeconds: 5`. Solo un rechazo de la credencial o un fallo sin causa conocida siguen siendo `space_access_denied`. Ningún fallo de apertura se recuerda como decisión: la llamada siguiente vuelve a intentarlo entero. `hebra_list_spaces` lleva `openError` en cada espacio: `space_quota_exceeded` o `space_key_unreadable` si el último intento de este proceso falló así (el de la clave también lo ve el propio listado al leer el nombre), `null` si abrió, si aún no se intentó o sin concesión.
- Pasar a un `space` sin permiso sigue dando `space_access_denied`. Ser miembro de la organización no
  concede contenido.
- Contrato con el relé: `GET /api/integrations/hebra/agent-directory`, solo credencial de agente, en
  lectura, con `Cache-Control: private, no-store`. Devuelve
  `{organizations: [{orgId, name, members: [{accountId, role: "admin"|"manager"|"member", name}],
  spaces: [{spaceId, name, granted}]}], spaces: [{spaceId, name, granted}]}`; `orgId` es
  `sha256("hebra-org:" + UUID)`, `accountId` es el mismo valor que `grant.accountId` del catálogo
  (`sha256hex("hebra-account:" + lowerCase(sub))`, contrato con Lumbre), y el
  `name` de un miembro o de un espacio puede ser `null` (el de un miembro se tolera ausente hasta que
  la ruta esté publicada). Un `role` de texto desconocido se enseña como `member`, como en Lumbre: el
  rol no concede nada y un rol nuevo de Sumego no debe dejar sin directorio a la organización. El `spaces` de primer nivel son los sueltos y aquellos donde su persona es
  invitada. Un campo de más, o una organización, un miembro o un espacio repetidos, invalidan la
  respuesta entera. No hay tope por recuento. Errores: 401 `credential_revoked`, 429 `rate_limited` con
  `Retry-After`, 503 `relay_unavailable`; una credencial de app o el emparejado legado reciben 404.
  Con `?include=visibility` (D31), que es como lo pide hebra-mcp, cada espacio de una organización trae
  además `visibility: "organization"|"restricted"`; sin el campo, o con otro valor, cuenta como
  restringido. El relé solo lo añade a quien lo pide, porque un hebra-mcp anterior rechaza el
  directorio entero si trae un campo de más. Los espacios de primer nivel no lo llevan nunca.
- `granted` no concede acceso. Lo que `hebra_list_spaces` y `hebra_list_organizations` enseñan como
  `granted` sale del catálogo fresco (`/spaces/agent-access`), que es lo que comprueba `space`, y el
  nombre descifrado de un espacio con concesión gana al publicado. Una concesión del catálogo que el
  directorio aún no trae sale en `hebra_list_spaces` sin organización.
- Salida de `hebra_list_spaces`: `{spaces: [{spaceId, name, organization: {orgId, name} | null,
  granted, openError}], organizationsAvailable}`. `openError` es `null` o lo que impidió abrir un
  espacio con concesión la última vez en este proceso (ver arriba). Con el directorio no disponible, quedan los espacios con concesión,
  `organization: null` y `organizationsAvailable: false`: nunca rompe el acceso a los espacios ni a la
  biblioteca personal. Un 401 responde `space_access_denied`, como el catálogo.
- `hebra_list_organizations` (`limit`, `cursor`) añade `isSelf` a cada miembro, comparando con el
  `accountId` del registro del agente. Con el directorio no disponible responde
  `organizations_unavailable` con `reason` (`not_available`, `rate_limited` y `retryAfterSeconds` si se
  conoce, `relay_unavailable`, `invalid_response`, y `credential_revoked` con la credencial revocada,
  sin preguntar al relé, D24).
- Es un dato de permisos: cada llamada lo pide de nuevo, sin caché, y consultarlo no abre ninguna
  biblioteca ni consume un contexto de espacio. Los nombres no van a logs.
- Privacidad: `hebra_list_organizations` entrega el nombre y el `accountId` de otros miembros al
  proveedor de IA del cliente conectado, que los recibe como resultado de la herramienta.

#### Alta y emparejado web

`/authorize` valida primero cliente, callback, PKCE, recurso y scope. Inicia Sumego sin
exigir un vínculo previo. Después del callback valida el ID token y fija el `sub`. Si la cuenta no
tiene biblioteca, crea una transacción de alta de un uso y empieza el protocolo de credencial de
agente de Lumbre que usa `DeviceLinkRequester`; la persona aprueba el dispositivo en Hebra.

El callback de Sumego termina en `GET /lumbre/pairing/start`, con la cookie de transacción. Esa ruta
enseña el aviso previo (el nombre del cliente que pidió la conexión y el host al que volverá el acceso, la cuenta que va a conectar y si es una renovación) con el enlace que sale
hacia Lumbre mientras espera el código, o la página de espera si ya pasó de esa fase; sin una transacción viva de ese navegador
responde `invalid_session`.

hebra-mcp entrega a Lumbre `webOrigin` con el origen exacto `https://mcp.hebra.pro`, sin barra final,
ruta, query ni fragmento. Lumbre construye desde él el callback
`https://mcp.hebra.pro/lumbre/connect#code=…`; no acepta del cliente una URL de callback completa.
Una página mínima de ese origen elimina el fragmento de la URL y lo envía por `POST` al mismo
origen. La página lleva cookie de transacción, token de formulario de un uso, CSP sin recursos
externos, `Cache-Control: no-store`, protección de origen y límites de cuerpo. El código, los secretos y los
títulos no entran en URLs posteriores ni logs. Lumbre admite este retorno HTTPS exacto solo en el
resolver de `webOrigin`; no se añade `https://mcp.hebra.pro` a una lista que amplíe el CORS del relé.

La identidad del dispositivo se prepara en un diario de alta aislado, con directorio 0700 y
ficheros 0600. El diario puede conservar los identificadores y secretos mínimos necesarios para
revocar un efecto remoto y reanudar la limpieza después de una caída; lleva estado explícito, TTL y
ninguna ruta que pueda resolver como cuenta activa. Al arrancar, hebra-mcp recupera los diarios no
terminales: continúa una revocación pendiente o limpia uno caducado, y lo que no pueda resolver lo
reintenta el barrido sin frenar otra alta de esa cuenta. El TTL no autoriza a olvidar un efecto remoto sin intentar revocarlo ni a publicar una
cuenta incompleta. Un login nuevo y válido del mismo `sub` (ID token nuevo) sustituye al alta sin
terminar de esa cuenta aunque no haya caducado (3 nov 2026, incidente de la segunda cuenta): el
intento anterior pierde su sesión en memoria y se limpia con las mismas garantías (revoca su
credencial, nunca una cuenta ya publicada, y si no puede resolver el efecto remoto, el login sigue y el diario queda
en disco, sin sesión, pendiente para el barrido, que no lo olvida hasta revocar). Cuando un login falla, el log del callback lleva `reason` con la clase y el motivo
cerrado del error (p. ej. `RemotePairingError:unavailable:cleanup_revoke_failed`), nunca el mensaje,
tokens, `sub` ni email.

Antes de canjear el código se persiste la intención con el código y el verifier PKCE S256,
protegidos como secretos. Lumbre conserva un recibo por credencial, sin esos secretos en claro,
para recuperar exactamente el resultado de un canje cuya respuesta se perdió. La derivación de
los tokens depende del código **y del verifier**, con dominios distintos para lectura y escritura;
conocer solo el código no sustituye a PKCE. El replay comprueba dispositivo, cuenta, tipo de cliente
y los hashes vigentes de ambos tokens. Nunca recrea una credencial revocada ni sustituye una
rotada. El recibo desaparece con la credencial; los códigos antiguos sin PKCE no adquieren esta
capacidad. Los diarios nuevos del conector exigen S256. Un error HTTP genérico no demuestra que el
canje no ocurrió: conserva la intención bloqueada para resolver su resultado y revocarlo. Lo exceptúan
el 400 de `/exchange` (un cuerpo que nunca llegó a la transacción) y su 401 (código inválido,
caducado o credencial ya revocada), que sí son definitivos: no queda credencial viva de ese intento.

El dispositivo Blob V2 se registra ligado a esa credencial antes de pedir la prueba de propiedad.
La revocación de la credencial corta también el acceso de su dispositivo. La cancelación invalida
inmediatamente la capacidad de confirmar en memoria y persiste la limpieza pendiente antes de
intentar el efecto remoto; un fallo de disco no vuelve a habilitar la confirmación.

Antes de enseñar títulos, publicar la asociación o dejar que una herramienta abra el contexto,
hebra-mcp obtiene de Lumbre una concesión que prueba que el mismo `sub` es propietario del vínculo
exacto preparado. Solo entonces descarga hasta tres títulos, los presenta como texto sin interpretar
y pide confirmación. Confirmar publica atómicamente secretos, vínculo y registro de cuenta; abre el
contexto y reanuda el OAuth original. Cancelar, caducar o fallar revoca lo que se haya creado y
elimina el diario cuando alcanza un estado terminal. Si la revocación remota no está disponible, la
alta queda bloqueada y pendiente de limpieza, nunca activa.

El ID token aceptado por Lumbre conserva el plazo de §12.9. Si caduca mientras la persona aprueba
el dispositivo, hebra-mcp inicia otra autenticación con `nonce` nuevo y exige el mismo `sub`; puede
conservar únicamente la preparación temporal ligada a esa cuenta. Un `sub` distinto cancela y
limpia el alta. No se amplía el plazo, no se reutiliza un ID token consumido y la nueva
autenticación no cambia el cliente, callback, recurso ni scope originales.

#### Migración del dispositivo de David

El directorio actual queda inicialmente en su sitio como entrada heredada explícita con
`storage: "legacy-root"`; las cuentas nuevas usan `storage: "account-dir"`. Se conservan SQLite,
blobs, secretos, privados, dispositivo, store OAuth, grants, claves de cifrado de refresh y
registros de revocación. La migración es repetible y asocia la entrada heredada solo con un `sub` y
vínculo cuya propiedad haya demostrado Lumbre. Nunca se asigna al primer login, por email ni por el
orden de las familias.

Las familias antiguas sin `sub` solo pueden seguir resolviendo el vínculo heredado exacto que ya
autorizaron. No adquieren otra cuenta ni sirven para abrir una alta nueva. Access y refresh
existentes de David deben seguir funcionando sin reemparejar; si no se puede demostrar la
propiedad, la migración se detiene sin reasignar ni borrar datos.

La raíz heredada contiene además `oauth-tokens.json`, la clave global de cifrado de refresh y el
registro multiusuario. Retirar a David nunca elimina esa raíz completa. Antes de implementar la
retirada se mantiene un inventario versionado de TODO el estado personal de `legacy-root`: SQLite y
blobs de la biblioteca; secretos de emparejado y dispositivo; configuración y memoria de privados;
espacios; planes, registros de idempotencia, cachés y temporales; el contenido personal de
`jd-plans.sqlite`; diarios de alta o retirada; y entradas de David dentro de almacenes compartidos.
Después de revocar se borra únicamente lo que ese inventario atribuye a David. Se conserva solo el
control global identificado de forma expresa: store OAuth y sus claves globales, registro de cuentas,
generaciones y lápidas de retirada, y entradas de otras cuentas. Un fichero o fila sin clasificación
detiene el borrado; no se presume global ni personal por su ubicación.

#### Revocación y retirada

Cerrar una sesión OAuth, revocar una concesión, revocar el dispositivo y retirar una cuenta son
operaciones distintas. Un logout ordinario corta las familias que le correspondan y no borra la
biblioteca. La retirada persiste primero una marca y generación de bloqueo: desde ese instante no
se adquieren contextos, no se emiten ni refrescan tokens y ninguna operación en vuelo puede publicar
una respuesta o escritura posterior como vigente.

Después se invalidan pendientes, códigos y familias; se drenan peticiones, escritor y sync; y se
revoca en Lumbre la credencial de esa instalación. Solo tras confirmar la revocación remota se
borran los datos personales identificados por el registro: toda la raíz para `account-dir`, o el
inventario completo atribuido a David para `legacy-root`, incluidas sus filas en almacenes
compartidos. Un fallo de red deja la cuenta bloqueada con retirada pendiente y conserva lo
necesario para reintentar; no informa éxito ni
borra el único medio de revocar. La retirada es idempotente. Reiniciar, repetirla o ver una
concesión antigua no reduce su generación ni reactiva datos.

La confirmación de revocación remota y el borrado local son fases durables separadas: un reinicio
después de borrar los secretos no puede exigirlos de nuevo para terminar la retirada. Un fallo de
persistencia cuyo resultado sea ambiguo mantiene la cuenta bloqueada; no restaura en memoria un
estado activo que pueda contradecir la lápida ya escrita.

El borrado se limita a esa cuenta. Otra cuenta conserva sus familias, dispositivo, contextos,
biblioteca y accesos compartidos. Retirar membresía o permiso de un espacio u organización corta
ese contenido compartido conforme a §14, sin borrar ni abrir bibliotecas personales.

#### Despliegue, rollback y pruebas obligatorias

Dependencias de Lumbre para el despliegue: para que los fallos de una persona no bloqueen a las
demás hace falta su lote P14 (límites por `sub`, que usa la identidad del servidor), y para que las
peticiones válidas no gasten el cupo por IP, su lote P9.

Antes de migrar se hace una copia consistente y cifrada del volumen y se comprueba su restauración
en un entorno aislado. El rollback conserva los directorios de cuentas nuevas y las generaciones de
retirada. Una versión que no entiende el registro multiusuario no vuelve a servir tráfico: puede
cerrar temporalmente el conector, pero no reasignar cuentas a David ni restaurar una instantánea por
encima de escrituras o revocaciones posteriores.

El candidato conserva el pin versionado de `vendor/hebra`; un checkout local distinto no cambia el
contrato ni entra por accidente en el candidato. Si el pin no aporta el protocolo H-L7 requerido,
se actualiza mediante un cambio explícito y revisado, nunca reutilizando un checkout ajeno.

Las pruebas usan dos cuentas con UUID de nota, `spaceId` y `operationId` deliberadamente iguales y
cubren búsqueda, lectura, escritura, adjuntos, versiones, planes, idempotencia, errores, privados,
JDex, sync y espacios. Cubren dos primeras aperturas y dos altas simultáneas; fallo de disco y de
apertura; caída en cada frontera entre un efecto remoto, la escritura del diario y la publicación o
limpieza local, con recuperación al arrancar; caída en cada frontera de retirada; callback de otro navegador, replay,
doble confirmación, cancelación, vencimiento y cambio de `sub`; refresh de A mientras B opera; y
revocación de A durante autorización, emisión, introspección, refresh, sync y escritura. A no puede
ver ni alterar nada de B y B sigue funcionando al retirar A.

Las pruebas de capacidad (D22) cubren:

- Decenas de cuentas sintéticas conectadas por orden: ninguna recibe rechazo y cada una abre su
  personal y sus espacios.
- Sin llamadas, pasada la espera: 0 peticiones al relé, 0 bibliotecas abiertas y RSS de reposo.
- Muchas familias, logins simultáneos desde una IP y refresh desde una IP pasan. Una inundación
  anónima no impide un login real.
- Cierre y apertura simultáneos, retirada durante una reapertura y reinicio a mitad: nunca dos escritores.
- Cierre con subidas pendientes: no se pierden y el barrido las sube.
- Revocación y vuelta desde el conector sin perder datos, sin cambiar el estado de otra cuenta.
- Retirada tras un SIGKILL con el PID repetido.
- Memoria por encima del umbral: espera en orden de llegada y 503 con `Retry-After`, sin distinguir
  quién conectó antes.

La aceptación real comprueba por separado, con David, Mikel y una tercera cuenta conectados a la vez:
biblioteca personal de cada una; un espacio compartido autorizado; un espacio de organización
autorizado y la lista de organizaciones, miembros y espacios; un espacio sin permiso; conexión desde
claude.ai y desde Claude Code; y el caso en que comparten membresía pero una intenta enumerar, buscar,
leer y modificar la biblioteca personal de otra. Todos esos intentos fallan sin revelar títulos, IDs,
recuentos ni diferencias de error. Antes del despliegue se miden, con bibliotecas de tamaño real, RSS,
latencia con varias personas activas, coste de reabrir, primera descarga y límites del relé; `mem_limit`
sale de esa medición. El mismo candidato pasa revisión de seguridad, pruebas afectadas y el gate completo.

### 12.11 Conexión limitada a un contexto (D31, 24 dic 2026)

Una conexión de solo lectura que alcanza la biblioteca personal o lo de una organización, nunca las
dos cosas. El límite lo pone el servidor en cada llamada; lo que diga o mande el cliente no lo cambia.

**Autorizar.** El cliente pide `scope=hebra:read`, a secas. Tras el login de Sumego, la página ofrece
«Mi biblioteca personal» y cada organización del directorio (D22), sin ninguna marcada; el servidor
solo acepta una de las que ofreció. Si el directorio no responde, ofrece solo lo personal y lo dice.

- Exige una biblioteca ya conectada: si la cuenta no la tiene, lo dice y no empieza un alta.
- Lo elegido es el `scope` de la familia, y el de la respuesta de `/token`: `hebra:read:personal` o
  `hebra:read:org:<orgId>`, con el `orgId` de `hebra_list_organizations`. Un refresh lo conserva y no
  puede pedir otro (`invalid_scope`). Repetir uno ya usado corta la familia, pida el scope que pida.
  Cambiar de contexto es volver a autorizar.
- No se anuncia en `scopes_supported`: un cliente de hoy pediría los dos. Pedir los dos a la vez, o
  uno ya elegido, es `invalid_scope`. Con el login de Lumbre no existe.
- El cliente `hebra-mcp-fragua` (`client_name` «Fragua», callback en `127.0.0.1`) solo puede pedir
  `hebra:read`: no hay camino para que obtenga una conexión entera. El broker de Lumbre tiene que
  conocer ese `client_id`.
- La concesión de Lumbre sigue siendo la de siempre: el límite es de hebra-mcp, encima de ella.

**Leer.** `src/server/access/` decide, por alcance, qué herramientas existen, qué contexto ven y qué
abre su `space`:

| Alcance | `space` | Lee |
|---|---|---|
| Entero (`hebra:mcp`) | como siempre | como siempre |
| Personal | cualquiera, también `personal`: `space_access_denied` | la biblioteca personal, con sus privados |
| Organización | obligatorio; sin él, `space_access_denied` con `reason: "space_required"` | los espacios que cumplen las tres condiciones |

- Las tres condiciones de un espacio: es de esa organización; está abierto a toda ella
  (`visibility: "organization"`) y con nombre publicado; y la persona se lo ha dado a este agente. Se
  miran con el directorio recién pedido al empezar la llamada y otra vez antes de responder, además del
  catálogo de concesiones de siempre: restringirlo o retirar el permiso a mitad no deja salir lo ya
  leído. Sin directorio, `organizations_unavailable` y no se lee nada.
- Lo que no se alcanza responde igual que un espacio que no existe, y no se abre.
- Herramientas: una lista cerrada de lecturas (`src/server/access/read-tools.ts`); la conexión de
  organización suma `hebra_list_spaces`, que solo enseña los espacios de esa organización que cumplen
  las condiciones. Ninguna escribe. Fuera, aunque lean: `hebra_status`, la papelera, los autores,
  `hebra_list_organizations` y Johnny.Decimal. Una herramienta nueva no entra hasta añadirla. El
  servidor no tiene recursos ni prompts: serían otra puerta sin este límite, y un test lo exige.
- Lo que tarda en notarse una pérdida de acceso: una concesión retirada o un espacio restringido, en la
  llamada siguiente; salir de la organización, hasta 30 s, lo que Lumbre recuerda quién es miembro. Lo
  ya leído queda en la conversación de la IA: este servidor no lo puede retirar.
- Las claves y el cifrado no cambian: el servidor abre lo mismo que ya abría para esa cuenta.

**Volver atrás.** Una versión anterior a D31 solo deja pasar `hebra:mcp`: una familia limitada recibe
401, nunca acceso entero. Orden de publicación en `deploy/README-deploy.md`.

### 12.12 Credencial de notas (D32, 25 dic 2026)

Un access más estrecho que sale de una conexión limitada (§12.11) y solo alcanza las notas que se le
dicen. La pide quien tiene la conexión, por ejemplo un lanzador, para dársela a quien solo necesita
esas notas.

**Pedirla.** `POST /token` con un intercambio de RFC 8693, todo en el cuerpo del formulario:

| Campo | Valor |
|---|---|
| `grant_type` | `urn:ietf:params:oauth:grant-type:token-exchange` |
| `client_id` | el de la conexión |
| `subject_token` | su access vigente |
| `subject_token_type` | `urn:ietf:params:oauth:token-type:access_token` |
| `requested_token_type` | opcional; el mismo valor que `subject_token_type` |
| `scope` | de 1 a 100 `hebra:read:note:<uuid en minúsculas>`, separados por espacios |
| `resource` | opcional; el de este servidor |

Responde `access_token` (`hmcp_nt_…`), `issued_token_type`, `token_type`, `expires_in` (900) y `scope`,
con las notas concedidas sin repetir. No hay refresh: para seguir, se pide otra.

- `invalid_request`: el `subject_token` no vale (caducado, revocado, de otro cliente, un refresh, una
  conexión `hebra:mcp` u otra credencial de notas; no dice cuál) o hay un campo que no se atiende.
  `invalid_scope`: algo que no es una nota, ninguna o más de 100. `invalid_target`: otro `resource`.
  No comprueba que las notas existan: sería una forma de preguntarlo.
- 429 `too_many_note_credentials`, con `Retry-After`: la conexión ya tiene 32 vivas. No se da otra ni
  se retira ninguna, porque cortaría a quien la esté usando: hay que retirar una con `/revoke` o
  esperar. No gasta el cupo de fallos de la dirección, cuyo 429 es `too_many_requests`.
- 503 `temporarily_unavailable`: Lumbre no responde o falla este servidor. El log lo distingue
  (`oauth.token`, `result: "unavailable"` o `"error"`), sin contenido.
- No lleva CORS: es de servidor a servidor, y una página web no tiene por qué pedir una.

**Qué alcanza.** Lo que alcanza su conexión, y de ahí solo esas notas. Las reglas de `space`, las
condiciones de los espacios y los privados siguen valiendo; nombrar una nota no abre nada más.

- El límite va en la configuración de privados de la llamada (`onlyNoteIds`, `notes-access.ts`), que es
  por donde ya pasan todas las herramientas y la puerta final (§6.3): una nota de fuera es una nota
  oculta. Leerla da el mismo `not_found` que una inexistente, y no sale al buscar, en `hebra_grep`, al
  listar, como enlace o retroenlace ni en un recuento.
- Acotadas: `hebra_read_note`, `hebra_note_outline`, `hebra_search`, `hebra_grep`, `hebra_list_notes`,
  `hebra_links`, `hebra_list_versions`, `hebra_read_version`, `hebra_list_attachments` y
  `hebra_read_attachment`; en una organización, también `hebra_list_spaces`, que nombra espacios y no
  notas.
- Rechazadas: todas las demás. Las etiquetas, propiedades y carpetas salen de consultas sobre la
  biblioteca entera; los ficheros sueltos y sus hojas no son de una nota. La clasificación está en
  `src/server/access/note-tools.ts`: lo que no está ahí se rechaza y hace fallar un test.
- Un adjunto de una nota de la lista se lee aunque otra nota de fuera use los mismos bytes: rechazarlo
  diría que esa otra existe. Si la otra es privada, sigue sin leerse, como siempre.
- El texto de una nota de la lista sale tal cual, con los títulos de otras notas que nombre.
- `hebra_list_versions` y `hebra_read_version` no dicen quién editó: sin `editedBy` ni
  `namesResolved`, `purged` solo con `at`, y `authors: true` es `invalid_input`. Es lo mismo por lo que
  se rechaza `hebra_note_authors`.
- Salvo con los adjuntos y las etiquetas privadas (abajo), ninguna consulta depende de lo de fuera: el tiempo diría si
  existe. Preguntar por una carpeta, una palabra, un título, una etiqueta, un enlace por id o una versión de fuera hace las
  mismas consultas que preguntar por algo inventado. Listar, los enlaces, los títulos y `hebra_grep`
  van desde la lista, por id; `hebra_grep` lee esas notas sin el prefiltro de trozos, que es de toda la
  biblioteca. `folder` se resuelve solo entre las carpetas de esas notas y las que las contienen: una
  subcarpeta sin ninguna de ellas no existe. Lo comprueba `test/store/only-ids.node.test.ts`, con las
  consultas y sus planes, y que los resultados, el orden y los cursores son los del motor.
- `hebra_search` busca en un almacén de Hebra en memoria con las notas de la credencial y nada más
  (`src/store/note-search-index.ts`): mismo tokenizador y mismas reglas, porque es el mismo motor. Las
  privadas y las bloqueadas no entran, así que una bloqueada de la lista se lista pero no sale al
  buscar, tampoco por su título. Con `linksTo` hacia una de ellas tampoco sale nada; `hebra_links` sí
  da sus retroenlaces.
  - Se crea con la primera búsqueda y en cada una se pone al día con las notas que hayan cambiado. Se
    cierra a los 60 s de la última, o antes con el almacén: tras retirarse o caducar la credencial, su
    texto no pasa de ahí en memoria. No se escribe en disco.
  - Hasta 3 MiB de texto entre todas las notas; con más, `invalid_input` con `field: "noteIds"` y el
    límite, y queda leerlas o usar `hebra_grep`. Cada biblioteca guarda hasta 32 MiB de índices entre
    búsquedas; por encima cierra el que hace más que no se usa.
- Una petición a `/mcp` lleva como mucho una llamada a una herramienta; con más, 400 y `-32600` sin
  ejecutar ninguna. En un lote, las diferencias de tiempo se suman. Las demás conexiones siguen con los
  lotes de siempre.

**Qué se puede deducir de lo de fuera, y se acepta.**

- `versionId` es una secuencia de toda la biblioteca (límite C10, §5): entre dos versiones de una nota
  de la lista se ve que hubo actividad en otras, no cuáles ni qué. En un espacio es el `rev` del relé,
  con el mismo límite.
- El tamaño de la biblioteca: cada llamada lee todas sus carpetas para saber cuáles son privadas. Una
  búsqueda tarda 2,6 ms con 3 000 notas y 3,8 ms con 10 000, se pregunte lo que se pregunte.
- Si existe algo de fuera ya no se distingue por el tiempo. Medido por HTTP (25 dic 2026) con 3 000 y
  10 000 notas y la mitad casando, preguntando por una carpeta, una palabra, un trozo o un título de
  fuera y por otro inventado: se acierta entre el 46 y el 53 % por petición, lo mismo que al azar, y
  entre el 47 y el 58 % con la media de diez. Con la conexión entera, donde sí se ven, entre el 82 y el
  100 % por petición.
- El nombre de una etiqueta configurada como privada: filtrar por ella responde vacío sin consultar, y
  con unas diez peticiones el tiempo confirma que está en la configuración. No dice qué notas la llevan.
- Los bytes compartidos: de cada adjunto de la nota se miran las notas y los ficheros que tienen esos
  mismos bytes, porque si alguno es privado no se lee. Hay que mirar los de fuera para saberlo, y la
  credencial no puede enlazar bytes que no estén ya en sus notas.

**Cómo muere.** A los 15 min; al acabar su conexión por lo que sea (revocada, caducada, logout, cuenta
retirada u `oauth-revoke-all`); o antes, con `/revoke` y el mismo `client_id`, que retira esa y no toca
la conexión. Se guarda solo su SHA-256 y solo en memoria: reiniciar el servidor las retira todas.
Hasta 32 vivas por conexión.

## 13. Ficheros de trabajo con vuelta (D12, 10 oct 2026)

Decidido por David el 10 oct 2026 (tarea D de Lumbre c4f2fd52). Parte del contrato de la sonda
de Hebra (`docs/sondas/opcion-d-contrato.md`, en `59b5d403`) y de la aceptación AC1-AC7 del audit
`docs/audits/2026-10-10-sqlite-o-markdown.md`; el código es propio (D5): nada del prototipo
`scripts/sonda-d/hebra-d.ts` se copia. Código en `src/workdir/` y `src/store/body-writes.ts`.

### 13.1 Órdenes

- `hebra-mcp checkout --dir <carpeta> <selección> [--forzar]`: ronda de sync y saca las notas como
  `.md`. Selección: `--all`, `--consulta <texto>` (búsqueda FTS), `--titulo <título exacto>` y
  `--carpeta <ruta>` (con sus subcarpetas). `--consulta` y `--titulo` se repiten y se suman; con
  `--carpeta` además, solo entra lo de esas carpetas. Un título sin nota se lista. Imprime las
  rutas (hasta 60; con más, el patrón) y cómo devolverlas. Una nota ya sacada conserva su ruta; si
  su fichero tiene una edición sin devolver no se pisa (se lista), salvo con `--forzar` o si esa
  edición ya quedó en una copia de conflicto (§13.4). Un fichero que ya está en la ruta sin ser de
  la carpeta (sin metadatos) y con otro contenido tampoco se pisa sin `--forzar`.
  - Qué sale lo decide un filtro de privados hecho DESPUÉS de leer las notas, con la fila leída
    (carpeta efectiva y etiquetas de su cuerpo): una ronda de sync que vuelve privada una nota a
    mitad del `checkout` no la deja en disco. Y con la época de privacidad de la puerta final
    (§6.3): se toma antes de seleccionar por título, consulta o carpeta y de leer, y se compara
    después del filtro, con la configuración releída;
    si cambió (una fila pudo leerse en un estado privado que el filtro ya no ve), se vuelve a
    leer todo, como mucho tres veces, y si no se queda quieta no se saca nada (error, «repite
    checkout»).
  - Cada `checkout` repasa lo sacado antes: una nota que ya no puede salir (privada, en la
    papelera, bloqueada, archivada o borrada) se retira (fichero, base y metadatos) si su fichero
    no está editado; si lo está, se avisa con una cifra, sin nombrarla, y no se toca.
- `hebra-mcp apply [--conflicto copia|rechazar] [--simular|--dry-run]`: devuelve las cambiadas
  (§13.4), espera una ronda e imprime el resumen y un diff compacto (líneas cambiadas recortadas
  alrededor del cambio, 6 por nota y unos 3 000 caracteres en total). `--simular` imprime lo mismo
  sin abrir la biblioteca ni escribir nada: ni lote, ni metadatos, ni nota.
- `hebra-mcp undo --lote <lote>`: deshace un lote (§13.5).
- `hebra-mcp status [--rutas]` y `hebra-mcp diff [--stat] [ficheros…]`: consulta, sin abrir la
  biblioteca. `status` da cifras de lo editado sin devolver, en conflicto, lo que falta, lo que no
  tiene seguimiento y las bases dañadas (5 rutas por lista; todas con `--rutas`) y avisa si la
  sacada tiene más de 24 h. `diff` es el unificado base → editado de las cambiadas.
- Sin `--dir`, `apply`, `undo`, `status` y `diff` buscan la carpeta subiendo desde el directorio
  actual y, si no, en un subdirectorio inmediato cuando solo uno la tiene.
- Salida: 0 todo limpio; 1 si alguna causa visible en el informe (§13.4) no entró limpia (copia de conflicto, rechazada, no disponible,
  bloqueada, base dañada, en conflicto de antes, demasiado grande, o la ronda trajo otra versión de
  una nota devuelta); 2 error de uso o de la carpeta. stdout es de quien lanza la orden (rutas y
  títulos, como en `pair`); stderr, los eventos cerrados de §6.4, sin títulos, cuerpos ni rutas.

### 13.2 Carpeta de trabajo

```
<carpeta>/
  <carpetas de Hebra saneadas>/<título saneado> (<8 primeros del id>).md   ← el cuerpo, byte a byte
  .hebra-d/
    checkout.json            { version: 1, biblioteca, sacadaEn, notas: [{ id, ruta }] }
    notas/<id>.json          { id, ruta, rev, sha, sacadaEn, conflicto? }
    base/<id>.base           el cuerpo base
    lotes/<lote>/diario.jsonl, base/<id>.base, cambios.diff
    cerrojo                  { pid, … } mientras corre checkout, apply o undo
```

- El `.md` es la nota tal cual, sin cabecera: los metadatos van aparte.
- `sacadaEn` va por nota (cuándo se tomó su base: `checkout`, o el `apply`/`undo` que la puso al
  día); el de `checkout.json` es el más antiguo. El aviso de 24 h de `status` mira el más antiguo:
  una sacada parcial reciente no rejuvenece las demás.
- Las `ruta` de los JSON se normalizan al leerlas (`\` → `/`, NFC). Una absoluta (también `C:`),
  con `..`, dentro de `.hebra-d` o sin `.md` es «base dañada»: ni se lee ni se escribe fuera de la
  carpeta (`safeRuta`, `src/workdir/layout.ts`).
- `cerrojo`: `checkout`, `apply` y `undo` lo crean con su PID y lo quitan al acabar. Se crea
  en exclusiva con `open(…, 'wx')`, que funciona también en exFAT (la pieza común con
  `writer.lock` es `src/lock/exclusive-file.ts`). Un fichero ilegible o vacío es de quien lo está
  escribiendo hasta pasados 10 s. Uno de un proceso muerto se aparta con `rename` y solo se borra
  si es el que se juzgó obsoleto; si ya no está, se reintenta sin apartar nada, y si otro proceso
  lo cambió entre medias se devuelve a su sitio y la orden responde que otro proceso la está usando, con su PID si se lee (MCR-05); solo si tras tres intentos sigue cambiando responde «repite la orden». Un
  PID reutilizado por otro proceso hace que el cerrojo parezca vivo hasta que este termine.
  Una segunda orden sobre la misma carpeta sale con 2 y lo dice; uno de un proceso muerto se
  retira. `status`, `diff` y `apply --simular` no lo toman (no escriben).
- Las bases no terminan en `.md` (un `**/*.md` no las toca) y se comprueban contra su `sha`: una
  base tocada es «base dañada» y no se devuelve (`checkout --forzar` la rehace).
- Los JSON se escriben con temporal y `rename`. La base nueva se escribe como `<id>.base.next`,
  después los metadatos y después el `rename`: un corte entre los dos últimos se completa en la
  siguiente lectura.
- `biblioteca` es el `library_id`: `apply` y `undo` se niegan con otra biblioteca.
- La correspondencia fichero → nota vive en `checkout.json`: renombrar o mover un fichero no
  cambia el título (sale del cuerpo); el renombrado sale como «falta» y el nuevo como «sin
  seguimiento», y ninguno se devuelve.

### 13.3 Nombres y plataformas

- Título más los 8 primeros del id; carpetas de Hebra como directorios. Todo en NFC.
- `: * ? " < > | / \` y los caracteres de control pasan a `-`; sin espacios ni puntos al final;
  sin punto al principio (un directorio oculto se lo saltan `rg` y otros); los nombres de
  dispositivo de Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM0-9`, `LPT0-9`, también con `¹²³`, en
  cualquier caja y con cualquier extensión) llevan `_` delante. Título recortado a 150 bytes UTF-8
  sin partir un carácter; sin título, «Sin título».
- Dos rutas que solo difieren en mayúsculas o en NFC/NFD son la misma (en macOS y Windows lo
  serían): la segunda lleva el id entero. Al leer la carpeta, se compara en NFC y, si el sistema
  de ficheros no distingue mayúsculas (se mira en la propia carpeta), también sin ellas.
- Las rutas de `checkout.json` van con `/`; una ruta con `\` de Windows se lee igual.
- El diff es propio (`src/workdir/diff.ts`), no el `diff` del sistema: líneas comparadas byte a
  byte (un `\r` cuenta) y un tope de memoria (con más de 4 000 pasos de Myers sin terminar, el
  tramo central sale entero como quitado y añadido).

### 13.4 `apply`

Abre un lote y, por cada nota cuyo fichero difiere de su base (sin conflicto anterior), en orden
de ruta: anota «intento» en el diario (con los SHA de la base y del editado), guarda la base en el
lote y pide al escritor `replaceBody`, que en UN turno de la cola (`src/store/body-writes.ts`):

1. Aplica el filtro de privados (D3). Una nota borrada, en la papelera u oculta, o un cuerpo que la
   dejaría con una etiqueta privada: «no disponible», sin escribir y sin decir cuál de las cuatro.
2. Nota bloqueada (o cuerpo que lo parece): «bloqueada», sin escribir.
3. **«Ya estaba»**: si el cuerpo actual ya es el editado, no escribe. Es lo que hace repetible un
   `apply` cortado (§13.8).
4. Si el cuerpo actual es la base: instantánea forzada (`noteVersionSnapshot`) y `noteSave`.
5. Si cambió por debajo: con `copia` (por defecto), busca una copia de conflicto viva y VISIBLE
   de esa nota con el mismo cuerpo editado (una que pasó a oculta no se reutiliza ni se nombra,
   ni en la salida ni en los metadatos del lote: C4 de la revisión de Codex, 11 oct 2026; y la
   que la ronda de después del lote deja oculta no sale en la salida: la puerta final, §6.3,
   tras esa ronda, `test/privacy/codex2-workdir-post-sync.test.ts`, abajo; el diario del lote, escrito
   antes de la ronda, la conserva para que `undo` la pueda mandar a la papelera, y `undo` la
   vuelve a comprobar en su turno) y, si
   no la hay, `noteSave` con el SHA de la base vieja y un
   `expectedLocalSeq` de -1: el motor deja el texto en una copia visible (`conflictOf`) y no toca
   el original. El `local_seq` de la sacada no viaja: el motor escribe in situ si coincide aunque
   el cuerpo sea otro, y uno que coincidiera por casualidad (carpeta copiada de otra máquina,
   biblioteca re-emparejada) pisaría la edición ajena. Con `rechazar`, no escribe.
   En los dos casos la nota queda «en conflicto» y no se vuelve a devolver hasta otro `checkout`.

Después pone al día los metadatos, anota «hecho» con el resultado y añade su diff a
`cambios.diff`. Cada nota entra entera o no entra (una transacción del motor); el lote no es
atómico y repetir `apply` completa lo pendiente. Cada escritura pide su ronda sin esperarla (el
runner las encadena, §8); al final se espera una (`syncRound`) y se relee: si la ronda trajo otra
versión de una nota recién devuelta (otro dispositivo la editó a la vez), lo dice; el motor ya la
resolvió con una copia de conflicto. Si esa versión llega en una ronda ANTES de escribir la nota,
sale como copia de conflicto en el paso 5.

**El informe, por la puerta final** (§6.3; R3-8 de la 3.ª revisión de Codex): tras esa ronda, con
el almacén de después y la configuración de AHORA (releída si `config.json` cambió, como en
`serve`; la que se usó al abrir solo vale para escribir), una nota devuelta que ya no se ve (ni
viva ni en la papelera) no sale en lo que se imprime: ni su ruta, ni su resultado, ni su diff, ni
en los recuentos del resumen, ni en el aviso de que la ronda trajo otra versión (que se lee ANTES
de la puerta: R4-1), ni en los avisos de las que no se devolvieron (base dañada, en conflicto de
antes, demasiado grande: R4-6); y de una copia de conflicto que ya no se ve no sale el id. Con una
configuración que ya no se lee o no resuelve, ninguna sale. Lo mismo el informe de `undo` (§13.5):
lo que dice de una copia de conflicto (a la papelera, cambiada) solo sale si esa copia también se
ve, y si el diario no sabe su id, no sale (R4-7). El código de salida 1 se decide por las causas
que quedan en el informe tras ese mismo filtro; una copia, rechazo o cambio por sync que ya no
puede nombrarse no cambia el código por sí solo. No se repite nada (ya se escribió), y el diario, `cambios.diff` y los ficheros del
lote, escritos antes, no se tocan: son de quien tiene la carpeta de trabajo.

**Excepción a D2.** Es la única vía de hebra-mcp que reescribe el cuerpo entero, y solo existe
aquí, en local. El motivo de D2 (que nadie machaque a ciegas lo que no vio) lo cubren la
comprobación de base del motor, la instantánea forzada y la base guardada por lote.

### 13.5 `undo`, `status` y `diff`

`undo --lote` recorre el diario. Por cada nota que el lote escribió, o pudo escribir (un
«intento» sin «hecho», de un corte): si su cuerpo actual es el editado, vuelve a escribir la base
(instantánea forzada antes); si ya es la base, nada; si cambió después, no la toca y la lista. Una
copia de conflicto del lote va a la papelera (reversible) si sigue igual. En un lote cortado (sin
«hecho») decide la biblioteca, no las copias: si el original es el editado, se restaura; si no,
solo va a la papelera una copia de esa nota con ese cuerpo creada después del «intento» y que
ningún otro lote anotó como suya. Una copia oculta por los privados no se toca ni se cuenta, esté
o no en la papelera. La carpeta de trabajo
vuelve a la base si el fichero seguía como lo dejó el lote; si tenía otra edición, no se pisa y
queda «en conflicto». Repetir `undo` no hace nada.

### 13.6 Escritor único y sync

El CLI abre la biblioteca como `serve` (`openServeContext`: mismo directorio de datos, mismos
secretos de `pair`, mismo `config.json` de privados, mismo `writer.lock`), así que es el MISMO
dispositivo, no otro:

- **Si nadie tiene `writer.lock`**, el CLI es el escritor mientras dura la orden: escribe en la
  SQLite, sincroniza y atiende en `writer.sock` lo que le reenvíen otras sesiones; al cerrar,
  suelta el bloqueo.
- **Si otro proceso lo tiene** (un `serve` por stdio, `serve-http`), el CLI es lector: lee de la
  réplica en solo lectura y reenvía por `writer.sock` tres ops nuevas: `replaceBody` (el turno de
  §13.4, sin esperar la ronda; `{id, body, baseBodySha256, onConflict, privacy}`),
  `trashConflictCopies` (solo copias de esa nota con ese cuerpo; `copyId?`, `notBefore?` y
  `exclude?` para el lote cortado) y
  `syncRound` (pide una ronda y la espera hasta `AWAIT_ROUND_TIMEOUT_MS`). El escritor aplica la
  configuración de privados que recibe, como en las demás. Si el escritor no responde, el relevo
  de §8 (`routeWrite`). Un escritor de una versión anterior responde `invalid_request`: `apply`
  lo dice, se corta y no escribe.
- Por qué reenviar y no negarse: con Claude Code abierto casi siempre hay un `serve` vivo con el
  bloqueo, y negarse dejaría la orden inservible justo cuando se usa.
- Ronda de sync antes de `checkout` y después de `apply` y `undo`, en el escritor que sea. Si no
  responde a tiempo, la orden sigue: lo escrito ya está en la SQLite. Si el escritor es otro
  proceso, lo subirá su ronda; si era la propia orden, al salir no queda nadie sincronizando, y lo
  pendiente sube la próxima vez que un proceso de hebra-mcp abra la biblioteca (la salida lo dice
  así). Un escritor de una versión anterior que no conoce `syncRound` se dice como tal.

### 13.7 Límites

- **D no crea ni borra notas desde ficheros**: un `.md` nuevo sale «sin seguimiento» y uno borrado
  o renombrado, «falta»; ninguno se devuelve. Por eso no sirve como biblioteca de ficheros
  permanente: es una copia de trabajo que vuelve a Hebra y se tira.
- Sin adjuntos ni ficheros sueltos (`.base`, PDF, dibujos): solo cuerpos de nota. Un `![[…]]`
  editado viaja como texto.
- No salen: notas bloqueadas, papelera, copias de conflicto, archivadas y privadas (D3). Las
  ocultas del listado general sí salen con `--all` (es una preferencia de vista, no de
  privacidad).
- Un cuerpo que pasa del tope de una nota (`NOTE_BODY_MAX_BYTES`, 2 031 588 bytes en JSON, §5,
  medido igual que al crearla) no se devuelve: `apply` lo lista con sus bytes y el tope. El
  escritor lo comprueba otra vez en el turno de `replaceBody` con la regla de editar (un cuerpo
  que no crece respecto del actual pasa) y responde `invalid_input` con `field`, `limit` y
  `received`. Hasta el 27 nov 2026, 1 000 000 de unidades UTF-16.
- Copia en claro de lo sacado en el disco del agente, como cualquier fichero suyo.
- Rutas largas de Windows (260 caracteres) sin tratar; tampoco se ha corrido en Windows.
- Sin vigilancia de cambios: lo editado y olvidado lo cuenta `status` (con el aviso de 24 h).

### 13.8 Pruebas

En `test/workdir/`, sobre bibliotecas temporales, nunca la de David:

- `checkout-apply.node.test.ts`: AC1 (selecciones; fuera bloqueadas, papelera, archivadas, copias
  y privadas; nada privado en disco ni en stderr), AC2 y AC3 (`status`, `diff`, `--simular` sin
  escribir), AC4 (copia y rechazo, sin reenviar en cadena), AC6 (`undo`), base dañada, fichero
  renombrado, nombres de Windows, NFC, otra biblioteca, bloqueada y etiqueta privada.
- `apply-corte.node.test.ts`: AC5, la H1 de la sonda con un proceso hijo real y `kill -9` dentro de
  una nota. Sabotaje: `HEBRA_MCP_TEST_SABOTAJE=sin-ya-estaba` se salta el paso «ya estaba» en el
  `apply` repetido y el test sale rojo (una copia de conflicto duplicada).
- `otro-escritor.node.test.ts`: otro escritor vivo con sync sobre el relé en memoria y una «app»
  como la monta Hebra: reenvío, ronda que trae otra versión y escritor antiguo.
- Sin verificar aquí: la ronda real con la app de Hebra (segunda mitad de AC4 contra el relé de
  producción) y AC7 (coste), que midió la sonda.

## 14. Espacios compartidos: compatibilidad del consumidor (H-L7, 29 oct 2026)

La decisión de David del 24 oct es MCP apagado por defecto en cada espacio; cada miembro
lo enciende para su propio agente y los demás ven ese estado. El contrato de Hebra está en
`docs/privacidad-cifrado.md` §3 bis, decisión 3, y `docs/SPEC-HEBRA-COMO-BEAR.md`
§19.7, §20.4 y §21.6. Este primer corte prepara el consumidor: **todavía no abre espacios
desde las herramientas ni completa H-L7**.

- El submódulo aporta el formato vigente de registros. `SyncRunner.spaceEnvelope` conserva
  `authorId` (la cuenta de 64 hex, no el nombre del agente) y `minClient` en el sobre cifrado.
  La identidad del agente que debe mostrar la app la tiene que sellar el relé por separado.
- La vista de sync publica `syncMinClient` al motor; cuando un registro requiere un formato
  posterior, el motor baja pero no sube. `SyncRunner.clientOutdated()` permite consultar ese
  estado: el resultado `ok` de la ronda por sí solo no significa que haya subido.
- Una base marcada como espacio (`meta.space_id`) comprueba `assertSpaceUserWrite` dentro
  del mismo turno FIFO que la escritura. Abarca el escritor de herramientas y ficheros de
  trabajo, el destino de `writer.sock` y los métodos directos `noteCreate`/`noteSave`.
  Un formato futuro devuelve `client_outdated`; sin vínculo válido, `space_not_ready`.
  La comprobación lee el estado persistido, también después de reabrir el proceso.
- Las firmas y guardas del motor se reutilizan por tipos (`Pick` y tipos exportados), sin copiar su
  implementación ni ampliar la superficie de mutaciones permitida por D2.

La barrera de seguridad pendiente vive también en el servidor: las credenciales del agente
no deben obtener el registro reservado `hebra.reserved/account-key-v1` por el feed ni por
un conflicto CAS, ni los sobres dirigidos a la cuenta. Una concesión al dispositivo del
agente debe ser independiente de la privada de la cuenta y dejar de autorizar lecturas y
escrituras al apagarla o retirar la membresía. Abrir las rutas de gestión de espacios a una
credencial de agente no sustituye esa concesión.

`test/sync/space-format.node.test.ts` prueba la carrera FIFO, reapertura, ausencia de vínculo,
compatibilidad del personal y el sobre real con una ronda que frena una subida futura.
`test/sync/account-key-boundary.node.test.ts` documenta con claves efímeras un límite: quien
ya tenga la clave personal, una copia antigua del reservado y un sobre antiguo de espacio
puede abrirlos sin nueva red. No prueba que una cuenta real recibiera esos datos ni que
pueda pedir sobres nuevos; revocar acceso futuro no borra material ya recibido.

Quedan para el siguiente corte el contrato de concesión del relé, identificación inequívoca
de credenciales de agente al emparejar, selector y almacenamiento por espacio, comprobación
de acceso antes y después de cada herramienta, autor sellado como agente y el control propio
visible para los miembros. No se declara QA de producción con estas pruebas locales.


### H-L7: consumidor de concesiones de dispositivo (candidato 29 oct 2026)

Solo los espacios de `hebra_list_spaces` con `granted: true` (forma en §12.10, "Organizaciones", D22) tienen
membresía, permiso propio y concesión vigentes. Todas las herramientas de contenido aceptan `space?: string`:
omitirlo o indicar `personal` conserva la biblioteca personal; un UUID selecciona ese espacio.
Solo el literal exacto `personal` es la biblioteca personal (su respuesta es la misma que sin
`space`). Un UUID con el grant apagado, uno inexistente, uno malformado o uno en mayúsculas
(otro valor cualquiera, `PERSONAL` incluido) responden exactamente igual: `space_access_denied`,
con el mismo mensaje y la misma forma. Las respuestas compartidas incorporan un primer bloque de texto `{spaceId, name}` antes del contenido,
también en adjuntos.
El `name` es el del registro de alta del espacio (`readSpaceMeta`: un sondeo `postRecords` sin escritura,
cifrado con la clave del espacio, que se abre con el grant y se borra al acabar); se guarda en memoria
por hash del grant y se vuelve a leer si el grant cambia. Si el meta falta, no abre o el relé rechaza
el sondeo, es `null`, sin hacer fallar el listado ni revelar el motivo. Es contenido del usuario: nunca
entra en un log. No busca una nota en otras bibliotecas ni resuelve títulos entre bases.
Johnny.Decimal (`hebra_jd_*`) responde `space_not_supported` en espacios. Los comandos de
workdir siguen siendo personales; abrir con ellos una SQLite compartida responde
`space_access_denied`. El socket compartido tampoco publica los verbos de workdir.

El dispositivo registra una pública P-256 estable por origen, credencial y dispositivo en
`PUT /agent-device-key`. La privada vive en la nueva entrada `agent-device-key` de SecretStore,
que `unpair` borra. En `pair`, el registro precede a toda consulta de biblioteca y a la vista
previa; la privada solo se guarda después de confirmar, antes de persistir la credencial.
Fuera de `pair`, el registro (también el de un vínculo anterior a H-L7) solo se pide en el
camino compartido: al listar espacios o al resolver un `space` UUID. La biblioteca personal
no lo espera ni consulta el catálogo: funciona sin red y con un relé sin esta API, como antes
de los espacios (corrección del 29 oct 2026; el candidato anterior lo exigía también en el
sync y las herramientas personales). Un relé sin esta API deja cerrado solo el acceso
compartido (`space_access_denied`); desplegar el relé H-L7 es prerrequisito de ese camino.

El módulo compartido `spaces/agent-space-grant.ts` de Hebra valida y abre los grants del
catálogo `GET /spaces/agent-access`, comprobando espacio, bóveda, cuenta, credencial, dispositivo
y huella de pública. Solo entrega la clave del espacio: no usa el recoveryCode personal ni
consulta sobres o registros de clave de cuenta. El selector no permite activar permisos.

Cada grant tiene su propia SQLite, blobs, índices, planes y configuración de privados bajo
`spaces/<huella de origen y grant>`. Un marcador persistido ata la SQLite al mismo scope y
rechaza abrir una copia como personal o con otro scope. El IPC usa un socket con nombre
hash bajo `/tmp/hebra-mcp-<uid>` (directorio propio 0700 verificado) para respetar el límite de
ruta Unix; el bloqueo y los datos permanecen en el directorio aislado. Las instancias lectoras
reenvían al mismo escritor y éste vuelve a autorizar; JDex y workdir quedan cerrados allí.

Cada invocación de herramienta en un espacio consulta el catálogo sin caché exactamente dos
veces: al resolver el selector y al aceptar la respuesta, sea un resultado o un error. Ninguna
consulta anterior a la petición se reutiliza en otra invocación: quien llega con una lectura en
curso espera a una posterior, que comparten los que lleguen entonces (una en vuelo y una en cola
por cuenta como mucho, D22). Un lote JSON-RPC abre por adelantado como mucho 4 espacios, solo con
UUID canónico y sin repetir, con un único catálogo para todo el lote, y para si el cliente se fue; el
resto lo abre la herramienta al ejecutarse. Cada petición del sync compartido lo consulta antes y
después, y puede reutilizar una lectura de menos de 2 s (el relé controla además cada fragmento), y cada escritura que llega por `writer.sock` al entrar y antes de contestar. Dentro del
turno FIFO no hay red: antes de cada mutación, y de cada uso de los registros propios del MCP
(idempotencia, planes de sustitución y del JDex, contenido anterior de un fichero), se mira lo
ya sabido en local (una revocación vista por este proceso o marcada en disco por otro). Así una
revocación ya vista no deja escribir, y una latencia del relé no bloquea la cola de escrituras.
Una respuesta calculada durante una revocación no sale. Si un catálogo confirma que un grant ya no existe o ha cambiado, se marca su caché como
retirada en disco: no se reactiva su cola al volver a ver el mismo grant, ni tras reiniciar.
Una concesión nueva usa una base nueva. La falta de red rechaza acceso compartido sin tratarla
como consentimiento ni borrar datos. La política del servidor sigue siendo la autoridad sobre
lecturas y escrituras; los bytes ya entregados no se pueden recuperar.

Este corte conserva `authorId` de cuenta y `minClient` del sobre. Sigue pendiente el plumbing
compartido de `authorActorKind` sellado por servidor en transport/sync/SQLite/Rust/UI, asignado
al lote cliente H-L7, así como el control visual por miembro, la integración del relé y el gate
combinado final. No acredita cierre de H-L7, publicación ni QA con cuentas reales.
