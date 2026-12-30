# Teach a computer to recognize your school · علّم الحاسب يتعرّف على مدرستك

A lightweight, browser-only image-classification trainer for K-12 students. Students create classes for objects found only inside their school (Book, Pen, School bag, Chair and Whiteboard are suggested; classes can be added, renamed and deleted, for example Desk or Ruler), capture photos of those classroom objects with the webcam or device camera (recommended), or add them by multi-file upload or drag and drop, train a small model live in the browser, and then test it on a new image with per-class confidence bars.

Training is transfer learning that runs entirely on the student's device: a MobileNet v2 feature extractor turns each image into a feature vector, and a small dense classifier head (100 ReLU units → softmax over the classes, Adam) is trained on those features with TensorFlow.js. There is no server-side training, and images never leave the browser.

**ملخص بالعربية:** «علّم الحاسب يتعرّف على مدرستك» وحدة تعليمية تفاعلية لطلاب التعليم العام. ينشئ الطلاب فئات لأشياء موجودة داخل مدرستهم فقط، مثل الكتاب والقلم والحقيبة المدرسية والكرسي والسبورة، ويلتقطون صورًا لهذه الأشياء بكاميرا الجهاز داخل الفصل (الطريقة المقترحة)، أو يضيفون صورًا لكل فئة بالرفع أو السحب والإفلات، ثم يدربون نموذجًا صغيرًا مباشرة داخل المتصفح (TensorFlow.js مع MobileNet) ويتابعون الخسارة والدقة في رسم بياني، ثم يختبرون النموذج بصورة جديدة ويرون نسبة الثقة لكل فئة. تتوفر نسختان: «مع إرشادات» (خطوات، وتلميحات، وتنبيهات) و«بدون إرشادات» (واجهة نظيفة بأقل نص)، وكلتاهما بالعربية افتراضيًا مع زر للتبديل إلى الإنجليزية. لا تُرسل الصور إلى أي خادم.

## Run it

No build step. Serve the folder over HTTP (opening `index.html` directly with `file://` will not load the model):

```bash
# from the project folder
python3 -m http.server 3477 --bind 127.0.0.1
# then open http://127.0.0.1:3477/
```

`npx http-server` works too.

TensorFlow.js 4.22.0 and the MobileNet v2 (1.0, 224) weights are **vendored locally** in `vendor/` (about 15 MB), so the prototype does not need internet or a CDN at runtime.

## Pages and modes

| URL | What opens |
|---|---|
| `index.html` | Guided mode, Arabic |
| `index.html?mode=guided` or `guided.html` | With hints |
| `index.html?mode=clean` or `clean.html` | Without hints |
| add `&lang=en` | Start in English |

The header has two clearly labelled switches: **Explanation mode** (With hints / Without hints) and **Language** (العربية / English). Switching keeps the classes, images and trained model. Arabic uses right-to-left layout, English left-to-right.

**With hints (guided):**
- A four-step panel (prepare classes → add images → train → test). Each step has a short instruction and a "why it matters" note, and the current step is highlighted as the student progresses.
- "?" tooltip buttons on key controls and terms: class, training data, epoch, loss, accuracy, confidence, and the mode switch. They open on hover, keyboard focus or tap.
- Nudges: a class with fewer than 8 images, unbalanced classes (largest has at least twice the images of the smallest), a tip to vary angles and lighting, low training accuracy (below 80%), data changed after training, low prediction confidence (below 70%), and a reminder to train before testing.
- Short helper sentences under each section.

**Without hints (clean):** the same tool and the same functionality, with minimal labels. There are no steps, tooltips, nudges or helper sentences, so students work it out themselves. The functional guardrail and status messages still appear, because training has to explain why it is blocked.

**Guardrails (both modes):** training stays disabled until there are at least 2 classes and every class has at least 3 images, and a message names the classes that are short. If classes or images change after training, testing is blocked until the model is retrained. Files that are not readable images are skipped with a message.

## Camera consent and privacy

Both modes ask **«هل تريد تشغيل الكاميرا؟» / "Turn the camera on?"** every time a student chooses the camera, for both training and testing. The app calls the camera API only after **Camera on / تشغيل الكاميرا**. **Keep off (upload photos) / إبقاؤها مغلقة (رفع صور)** opens the file picker for the same class or test. While the camera is starting or running, **Turn camera off / إيقاف الكاميرا** stays visible and stops all camera tracks. Capturing a photo also turns the camera off. If there is no camera or permission is denied, students can upload photos instead.

Everything runs on this device, and no photos are uploaded. The browser only downloads the app and its model files.

## SDAIA competency mapping

Verified against the official SDAIA document *Data & AI Competency Framework for K-12 Education* (إطار كفايات البيانات والذكاء الاصطناعي للتعليم العام), First Version, September 2026. It defines twenty-two competencies across five domains for ages 3–18.

| Code | English name (as published) | Arabic name (as published) | How the unit addresses it |
|---|---|---|---|
| D2.3 | Machine Learning and Model Performance | تعلّم الآلة وأداء النماذج | Students build a simple classifier from labelled examples of classroom objects, watch it train over epochs, and test it on separate new photos of school objects, which distinguishes training from testing. |
| D1.2 | Collect, Organise and Represent Data | جمع البيانات وتنظيمها وتمثيلها | Students capture photos of classroom objects with the camera (or upload them), organise them into labelled school-object classes, and read the class counts; the guided nudges point out small or unbalanced classes. |

Sources:
- English: https://sdaia.gov.sa/en/MediaCenter/KnowledgeCenter/ResearchLibrary/Framework-for-K-12-Education-Q3.pdf
- Arabic: https://sdaia.gov.sa/ar/MediaCenter/KnowledgeCenter/ResearchLibrary/Framework-for-K-12-Education-Q3.pdf

A closely related competency that the unit also touches is **D1.4 — Judge Data Quality and Suitability** (الحكم على جودة البيانات وملاءمتها), through the nudges about too few or unbalanced images. It is not one of the two mapped competencies.

## Files

- `index.html`, `guided.html`, `clean.html`: the app and the two mode entry pages
- `css/styles.css`: layout, RTL/LTR, responsive styles
- `js/i18n.js`: every UI string in Arabic and English
- `js/app.js`: classes, uploads, webcam, training, chart, prediction, modes
- `vendor/tf.min.js`, `vendor/mobilenet/`: TensorFlow.js and MobileNet v2 weights
- `tests/e2e.cjs`, `tests/images/`, `tests/make_images.py`: Playwright test suite, synthetic test images, and the script that generates them
- `screenshots/`: screenshots from the test run

No sample school photos are shipped for students, so there is no image licensing or attribution to track. Students are encouraged to use the webcam or device camera to photograph objects inside their own classroom, and can also upload their own photos. Photograph objects only, without people's faces or names.

## Tests

```bash
cd tests && node e2e.cjs
```

The synthetic Book and Chair images can be regenerated with `python3 tests/make_images.py` (requires Pillow).

The suite needs Playwright (`playwright-core`) and Chrome. It covers both modes, both languages, desktop 1280×900 and mobile 390×844, and runs real training and prediction passes. It also runs `tests/consent.cjs`, which checks camera consent, camera shutdown, upload fallbacks, and network requests.

## Limitations

- The end-to-end test used simple synthetic drawings of a book and a chair, not real classroom photos. Real photos of similar-looking school objects, such as a book and a notebook, will be harder, which is a useful classroom discussion.
- The accuracy shown during training is measured on the training images, not on held-out images. Students should judge the model with new test images.
- Webcam capture needs camera permission and a secure context (localhost or HTTPS).
- Data is kept in memory only; reloading the page clears classes and images.
- MobileNet is a general ImageNet model. This activity is limited by its instructions to objects inside the school; the app does not automatically detect or reject photos taken elsewhere.
