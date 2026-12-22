# Hindi review

pOS ships every screen in English and Hindi (`src/i18n/hi.json`, 2920 strings). The Hindi was written without a native speaker, so it needs a review before the 1 January 2027 launch. This file is the worksheet for that review.

## How to review

1. Use the app in Hindi (Settings → Language → हिन्दी) next to this file, so each string is seen where it appears.
2. In the tables below, put ✓ in **OK?** when the Hindi is natural and says the same as the English. Otherwise write a better version in **Suggested Hindi**.
3. Keep anything in curly brackets exactly as it is, for example `{date}` or `{n}`. The app fills these in, and a unit test fails if one is changed, added or removed.
4. Keep brand and payment words in Latin letters where the app already does: pOS, UPI, UTR, PIN, QR, WhatsApp, CSV, PDF, TDS, HRA.
5. Send the filled-in file back. Changes go into `src/i18n/hi.json`, then `npm test` checks the placeholders and that no string is missing.

## What is already checked automatically

- Every string the screens pass to `t()`, `tr()` or `tx()` has Hindi (`tests/unit/polish.test.ts`).
- Every sign-in message, release note and fixed server error message has Hindi (`tests/unit/polish.test.ts`, `tests/unit/text.test.ts`).
- Every Hindi string keeps the same `{placeholders}` as its English.

The tests can't tell whether the Hindi is good, which is what this review is for.

## Glossary

The words below come up across the app. They were checked for consistency on 20 December 2026. If the reviewer prefers another word, change it everywhere at once.

| English | Hindi used | Notes |
| - | - | - |
| owner | मालिक | 99 strings. |
| tenant | किरायेदार | 153 strings. Two strings spell it किराएदार (see below). |
| tenancy | किराएदारी | 11 strings, all spelled this way. Should it be किरायेदारी, to match किरायेदार? |
| staff | स्टाफ़ | |
| workspace | वर्कस्पेस | |
| account | खाता | "Account" in Settings was अकाउंट and is now खाता, to match "Delete account" (खाता हटाएँ). "accountant" stays अकाउंटेंट. |
| delete | हटाएँ | |
| sign in | साइन इन | |
| invite | न्योता | 57 strings. |
| request (repair) | शिकायत | Repair requests. Home's "open requests" count used रिक्वेस्ट and now uses शिकायत. |
| request (account deletion) | अनुरोध | Kept apart from repair requests on purpose. |
| payment | भुगतान | "payment app" and "pay link" use पेमेंट ऐप and पेमेंट लिंक, as people say them. Is that right? |
| receipt | रसीद | |
| deposit | जमा राशि | |
| lease | लीज़ | |
| expense | खर्च | |
| repair | मरम्मत | |
| notification | सूचना | |
| feedback | सुझाव | Is सुझाव too narrow for bug reports? फ़ीडबैक is the alternative. |
| Privacy & security (Settings) | प्राइवेसी और सुरक्षा | |
| Privacy policy | निजता नीति | Settings says प्राइवेसी but the policy says निजता. Keep both, or use one? |
| overdue | देर / बकाया | देर for late payments ("7 days late"), बकाया for money still owed. |

## Open questions for the reviewer

1. **किराएदारी or किरायेदारी** for "tenancy" (11 strings).
2. **निजता नीति or प्राइवेसी पॉलिसी** for "Privacy policy", given Settings uses प्राइवेसी.
3. **सुझाव or फ़ीडबैक** for "feedback" (9 strings), since people also use Send feedback to report problems.
4. **पेमेंट ऐप / पेमेंट लिंक** next to भुगतान everywhere else.
5. Are the deletion screens clear that deleting a workspace can't be undone after 14 days?

## Strings to review before launch

These 340 strings are where a mistranslation can cost someone money, access or trust. The other 2580 strings are everyday screens (rent, tenants, requests, reports). Read those in the app after these, starting with Rent and the tenant's Pay sheet.

### Legal and privacy

What people agree to. A wrong word here can change a promise, so review these first. 57 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 1 | Who runs this site | यह साइट कौन चलाता है | | |
| 2 | pOS is rent-management software. This copy of it is run by the person or business that set it up (the operator). Property owners use it to manage their own rentals, and invite their tenants and staff. | pOS किराया प्रबंधन सॉफ़्टवेयर है। इसकी यह कॉपी उस व्यक्ति या कारोबार द्वारा चलाई जाती है जिसने इसे सेट अप किया (संचालक)। प्रॉपर्टी मालिक इससे अपने किराये का काम संभालते हैं और अपने किरायेदारों व स्टाफ़ को न्योता भेजते हैं। | | |
| 3 | For rentals, the property owner decides what is recorded about their tenants and staff. Questions about your tenancy records go to your owner first. | किराये के मामलों में, किरायेदारों और स्टाफ़ के बारे में क्या दर्ज होगा, यह प्रॉपर्टी मालिक तय करते हैं। अपनी किरायेदारी के रिकॉर्ड के सवाल पहले अपने मालिक से पूछें। | | |
| 4 | What we store | हम क्या रखते हैं | | |
| 5 | Account details: your name, email address, phone number, role, and a hashed password (we never store the password itself). | खाते की जानकारी: आपका नाम, ईमेल पता, फ़ोन नंबर, भूमिका, और हैश किया हुआ पासवर्ड (असली पासवर्ड हम कभी नहीं रखते)। | | |
| 6 | Rental records: properties, units, leases, rent charges, payments, UPI IDs and payment references (UTR), receipts, deposits, settlements, expenses and meter readings. | किराये के रिकॉर्ड: प्रॉपर्टी, यूनिट, लीज़, किराया शुल्क, भुगतान, UPI ID और भुगतान रेफ़रेंस (UTR), रसीदें, जमा राशि, हिसाब, खर्च और मीटर रीडिंग। | | |
| 7 | PAN, only if you or your owner add it, so it can be printed on rent receipts for HRA claims. Staff don't see it. | PAN, सिर्फ़ तब जब आप या आपके मालिक इसे जोड़ें, ताकि HRA दावों के लिए यह किराया रसीदों पर छप सके। स्टाफ़ इसे नहीं देखता। | | |
| 8 | Photos you attach to maintenance requests, comments and meter readings. | मरम्मत की शिकायतों, टिप्पणियों और मीटर रीडिंग के साथ लगाई गई फ़ोटो। | | |
| 9 | Device details for signed-in devices (browser and operating system) and, if you turn them on, push notification subscriptions. | साइन इन किए गए डिवाइस की जानकारी (ब्राउज़र और ऑपरेटिंग सिस्टम) और, अगर आप चालू करें, पुश सूचनाओं की सदस्यता। | | |
| 10 | Error reports and feedback: when the app hits an error it sends the error text, the screen, the app version and a rough device type (such as “Android · Chrome”), with email addresses, phone numbers, UPI IDs and links removed first. Feedback you send from Settings is kept with the same details. | एरर रिपोर्ट और सुझाव: ऐप में कोई गड़बड़ी होने पर वह गड़बड़ी का टेक्स्ट, स्क्रीन, ऐप वर्शन और डिवाइस का मोटा-मोटा प्रकार (जैसे “Android · Chrome”) भेजता है, और उससे पहले ईमेल पते, फ़ोन नंबर, UPI ID और लिंक हटा देता है। सेटिंग्स से भेजे गए आपके सुझाव भी इन्हीं विवरणों के साथ रखे जाते हैं। | | |
| 11 | How it is used | इसका इस्तेमाल कैसे होता है | | |
| 12 | Only to run the app: showing rent and requests to the people in your workspace, sending the notifications you ask for, and making receipts and statements. | सिर्फ़ ऐप चलाने के लिए: आपके वर्कस्पेस के लोगों को किराया और शिकायतें दिखाना, आपकी माँगी सूचनाएँ भेजना, और रसीदें व स्टेटमेंट बनाना। | | |
| 13 | No advertising, no tracking across sites, and no selling or renting of data. The app uses one sign-in cookie and no analytics cookies. | कोई विज्ञापन नहीं, साइटों के पार कोई ट्रैकिंग नहीं, और डेटा न बेचा जाता है न किराये पर दिया जाता है। ऐप सिर्फ़ एक साइन-इन कुकी इस्तेमाल करता है, कोई एनालिटिक्स कुकी नहीं। | | |
| 14 | Photos of meters, bills and payment screenshots may be sent to an AI provider to suggest the details, and the assistant may send the amounts, dates and names it needs to draft a reminder or answer a question about your reports. The operator chooses the provider: Groq, Google Gemini through Cloudflare AI Gateway, or another service they connect. | विवरण सुझाने के लिए मीटर, बिल और भुगतान स्क्रीनशॉट की फ़ोटो किसी AI प्रदाता को भेजी जा सकती हैं, और असिस्टेंट रिमाइंडर लिखने या आपकी रिपोर्ट से जुड़े सवाल का जवाब देने के लिए ज़रूरी रकम, तारीखें और नाम भेज सकता है। प्रदाता ऑपरेटर चुनता है: Groq, Cloudflare AI Gateway के ज़रिए Google Gemini, या कोई दूसरी सेवा जो वह जोड़े। | | |
| 15 | Nothing an AI suggests is saved until you check it. When the AI is busy or switched off, you type the details yourself, and the operator can turn it off at any time. | AI का सुझाया कुछ भी आपके जाँचने से पहले सेव नहीं होता। जब AI व्यस्त हो या बंद हो, तो आप विवरण खुद लिखते हैं, और ऑपरेटर इसे कभी भी बंद कर सकता है। | | |
| 16 | Where it is kept | यह कहाँ रखा जाता है | | |
| 17 | The app is hosted on Cloudflare Pages, and data (including attached photos) is stored in a Supabase Postgres database. Traffic is encrypted with HTTPS. | ऐप Cloudflare Pages पर होस्ट है, और डेटा (जोड़ी गई फ़ोटो समेत) Supabase Postgres डेटाबेस में रखा जाता है। ट्रैफ़िक HTTPS से एन्क्रिप्टेड रहता है। | | |
| 18 | Receipt verification pages (/verify) show only what is already printed on the receipt, to anyone with its code. | रसीद जाँच पेज (/verify) कोड वाले किसी को भी सिर्फ़ वही दिखाते हैं जो रसीद पर पहले से छपा है। | | |
| 19 | How long | कितने समय तक | | |
| 20 | Rent, payment and tenancy records stay for as long as the owner's workspace exists, because rent and tax records often need to be kept for years. | किराया, भुगतान और किरायेदारी के रिकॉर्ड तब तक रहते हैं जब तक मालिक का वर्कस्पेस मौजूद है, क्योंकि किराये और टैक्स के रिकॉर्ड अक्सर सालों तक रखने पड़ते हैं। | | |
| 21 | Error reports are deleted after 30 days, feedback after 12 months, and answered account deletion requests after 12 months. Sessions end after 30 days without use, or when you sign out. | एरर रिपोर्ट 30 दिन बाद, सुझाव 12 महीने बाद, और जवाब दिए गए खाता हटाने के अनुरोध 12 महीने बाद हटा दिए जाते हैं। 30 दिन इस्तेमाल न होने पर, या आपके साइन आउट करने पर सेशन खत्म हो जाता है। | | |
| 22 | Owners can download a full backup at any time from More → Backup & restore. | मालिक कभी भी और → बैकअप और रीस्टोर से पूरा बैकअप डाउनलोड कर सकते हैं। | | |
| 23 | Your choices | आपके विकल्प | | |
| 24 | You can see and correct your profile in Settings, sign out any device, and turn notifications off. | आप सेटिंग्स में अपनी प्रोफ़ाइल देख और सुधार सकते हैं, किसी भी डिवाइस को साइन आउट कर सकते हैं, और सूचनाएँ बंद कर सकते हैं। | | |
| 25 | Download my data, in Settings → Privacy & security, saves a JSON copy of what pOS holds about you: your profile, devices, notifications, feedback and the rent and repair records linked to you. Owners also get their full workspace backup. | सेटिंग्स → प्राइवेसी और सुरक्षा में "मेरा डेटा डाउनलोड करें" से pOS के पास आपके बारे में मौजूद जानकारी की JSON कॉपी सेव होती है: आपकी प्रोफ़ाइल, डिवाइस, सूचनाएँ, सुझाव और आपसे जुड़े किराये व मरम्मत के रिकॉर्ड। मालिकों को उनके पूरे वर्कस्पेस का बैकअप भी मिलता है। | | |
| 26 | Tenants and staff can ask their owner to delete their account from Settings → Privacy & security → Delete account. When the owner approves, your sign-in, devices, notifications and contact details are deleted. The rent and repair records the owner has to keep stay with them under “Former tenant” or “Former staff member”. | किरायेदार और स्टाफ़ सेटिंग्स → प्राइवेसी और सुरक्षा → खाता हटाएँ से अपने मालिक से खाता हटाने का अनुरोध कर सकते हैं। मालिक के मंज़ूर करने पर आपका साइन इन, डिवाइस, सूचनाएँ और संपर्क विवरण हटा दिए जाते हैं। किराये और मरम्मत के जो रिकॉर्ड मालिक को रखने होते हैं, वे “पूर्व किरायेदार” या “पूर्व स्टाफ़ सदस्य” के नाम से उनके पास रहते हैं। | | |
| 27 | Owners can delete their account and workspace from the same place. It is deleted 14 days later and can be cancelled until then. Tenants and staff are told, so they can download their data first; they keep their sign-ins but leave the workspace. | मालिक इसी जगह से अपना खाता और वर्कस्पेस हटा सकते हैं। यह 14 दिन बाद हटता है और तब तक रद्द किया जा सकता है। किरायेदारों और स्टाफ़ को बताया जाता है, ताकि वे पहले अपना डेटा डाउनलोड कर सकें; उनका साइन इन बना रहता है, पर वे वर्कस्पेस से हट जाते हैं। | | |
| 28 | For anything else, contact your property owner or the operator using the details below. Some payment records may need to be kept by law. | किसी और बात के लिए अपने प्रॉपर्टी मालिक या ऑपरेटर से नीचे दिए विवरण पर संपर्क करें। कानून के मुताबिक कुछ भुगतान रिकॉर्ड रखने पड़ सकते हैं। | | |
| 29 | Using pOS | pOS का इस्तेमाल | | |
| 30 | By creating an account or joining from an invite, you agree to these terms. If you don't agree, don't use the app. | खाता बनाकर या न्योते से जुड़कर आप इन शर्तों से सहमत होते हैं। अगर आप सहमत नहीं हैं, तो ऐप इस्तेमाल न करें। | | |
| 31 | Owners are responsible for the properties, tenants, staff and amounts they enter, and for having the right to share their tenants' and staff's details with them through the app. | मालिक अपनी दर्ज की गई प्रॉपर्टी, किरायेदारों, स्टाफ़ और रकम के लिए ज़िम्मेदार हैं, और इस बात के लिए भी कि उन्हें ऐप के ज़रिये अपने किरायेदारों और स्टाफ़ की जानकारी साझा करने का अधिकार हो। | | |
| 32 | Payments | भुगतान | | |
| 33 | pOS does not move money. Rent is paid directly between tenant and owner, by UPI, cash or bank transfer. “I have paid” is a claim that the owner confirms after checking their bank or UPI app. | pOS पैसे का लेन-देन नहीं करता। किराया सीधे किरायेदार से मालिक को UPI, नकद या बैंक ट्रांसफ़र से जाता है। “मैंने भुगतान कर दिया” एक दावा है, जिसकी पुष्टि मालिक अपना बैंक या UPI ऐप देखकर करते हैं। | | |
| 34 | Receipts, statements and agreements are made from the records in the app. Check them before relying on them, for example for HRA or tax. | रसीदें, स्टेटमेंट और एग्रीमेंट ऐप के रिकॉर्ड से बनते हैं। इन पर भरोसा करने से पहले, जैसे HRA या टैक्स के लिए, इन्हें जाँच लें। | | |
| 35 | Your account | आपका खाता | | |
| 36 | Keep your password and invite PINs private. You are responsible for what happens under your account. | अपना पासवर्ड और न्योते के PIN निजी रखें। आपके खाते से जो भी होता है, उसकी ज़िम्मेदारी आपकी है। | | |
| 37 | Don't use pOS for anything unlawful, to harass anyone, or to try to reach data that isn't yours. Accounts that do may be suspended. | pOS का इस्तेमाल किसी गैरकानूनी काम, किसी को परेशान करने, या दूसरों का डेटा देखने की कोशिश के लिए न करें। ऐसा करने वाले खाते निलंबित किए जा सकते हैं। | | |
| 38 | Availability | उपलब्धता | | |
| 39 | The operator tries to keep pOS running and backed up, but it is provided as is, without guarantees that it will always be available or free of errors. | संचालक pOS को चालू और बैकअप में रखने की कोशिश करता है, लेकिन यह जैसा है वैसा दिया जाता है, बिना इस गारंटी के कि यह हमेशा उपलब्ध या गलतियों से मुक्त रहेगा। | | |
| 40 | Owners should download a backup regularly. To the extent the law allows, the operator is not liable for indirect losses or for decisions made from the app's records. | मालिकों को नियमित रूप से बैकअप डाउनलोड करना चाहिए। कानून जहाँ तक अनुमति देता है, संचालक अप्रत्यक्ष नुकसान या ऐप के रिकॉर्ड के आधार पर लिए गए फ़ैसलों के लिए ज़िम्मेदार नहीं है। | | |
| 41 | Changes | बदलाव | | |
| 42 | These terms and the privacy policy may change as the app does. The date at the top shows the latest version, and using pOS after a change means you accept it. | ऐप बदलने के साथ ये शर्तें और निजता नीति बदल सकती हैं। ऊपर की तारीख नया वर्शन दिखाती है, और बदलाव के बाद pOS इस्तेमाल करने का मतलब है कि आप उसे स्वीकार करते हैं। | | |
| 43 | These terms are governed by the laws of India. | ये शर्तें भारत के कानूनों के अधीन हैं। | | |
| 44 | Privacy policy | निजता नीति | | |
| 45 | Terms of use | इस्तेमाल की शर्तें | | |
| 46 | Skip to content | सामग्री पर जाएँ | | |
| 47 | pOS | pOS | | |
| 48 | Home | होम | | |
| 49 | Back to pOS | pOS पर वापस जाएँ | | |
| 50 | Open pOS | pOS खोलें | | |
| 51 | Last updated {date} | आखिरी बदलाव {date} | | |
| 52 | Contact | संपर्क | | |
| 53 | Questions about this site or your data: | इस साइट या अपने डेटा के बारे में सवाल: | | |
| 54 | Questions about this site or your data: contact the operator of this pOS site. | इस साइट या अपने डेटा के बारे में सवाल: इस pOS साइट के संचालक से संपर्क करें। | | |
| 55 | If a translation differs from the English text, the English text applies. | अगर अनुवाद अंग्रेज़ी पाठ से अलग हो, तो अंग्रेज़ी पाठ ही मान्य होगा। | | |
| 56 | Legal | कानूनी | | |
| 57 | Verify a receipt | रसीद जाँचें | | |

### Delete account, deletion requests and Download my data

Irreversible actions and what happens to people's data. 83 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 58 | Delete account | खाता हटाएँ | | |
| 59 | Before you go | जाने से पहले | | |
| 60 | A JSON file with your account and the full workspace backup: properties, tenants, rent, payments and requests. | आपके खाते और पूरे वर्कस्पेस के बैकअप वाली JSON फ़ाइल: प्रॉपर्टी, किरायेदार, किराया, भुगतान और शिकायतें। | | |
| 61 | A JSON file with your profile, devices, notifications and the rent and repair records linked to you. | आपकी प्रोफ़ाइल, डिवाइस, सूचनाओं और आपसे जुड़े किराये व मरम्मत के रिकॉर्ड वाली JSON फ़ाइल। | | |
| 62 | Couldn't schedule the deletion. Try again. | हटाना तय नहीं हो सका। फिर से कोशिश करें। | | |
| 63 | Couldn't cancel the deletion. Try again. | हटाना रद्द नहीं हो सका। फिर से कोशिश करें। | | |
| 64 | Deletion scheduled | हटाना तय हो गया | | |
| 65 | Your tenants and staff were told, so they can download their data before then. | आपके किरायेदारों और स्टाफ़ को बता दिया गया है, ताकि वे उससे पहले अपना डेटा डाउनलोड कर सकें। | | |
| 66 | Your workspace and everything in it will be deleted on {date}. | आपका वर्कस्पेस और उसमें मौजूद सब कुछ {date} को हटा दिया जाएगा। | | |
| 67 | Your workspace is staying open | आपका वर्कस्पेस खुला रहेगा | | |
| 68 | Keep my workspace | मेरा वर्कस्पेस रखें | | |
| 69 | Delete your workspace | अपना वर्कस्पेस हटाएँ | | |
| 70 | Some rent records may need to be kept by law. Download them first if you need them. | कानून के मुताबिक कुछ किराया रिकॉर्ड रखने पड़ सकते हैं। ज़रूरत हो तो पहले उन्हें डाउनलोड कर लें। | | |
| 71 | Deleted after {n} days | {n} दिन बाद हटा दिया जाएगा | | |
| 72 | You can cancel any time before then | उससे पहले आप कभी भी रद्द कर सकते हैं | | |
| 73 | Everything goes | सब कुछ हट जाएगा | | |
| 74 | Properties, tenants, rent, payments, receipts, requests and photos | प्रॉपर्टी, किरायेदार, किराया, भुगतान, रसीदें, शिकायतें और फ़ोटो | | |
| 75 | Your tenants and staff are told today | आपके किरायेदारों और स्टाफ़ को आज ही बताया जाएगा | | |
| 76 | They keep their sign-ins but leave this workspace | उनका साइन इन बना रहता है, पर वे इस वर्कस्पेस से हट जाते हैं | | |
| 77 | Type {word} to confirm | पक्का करने के लिए {word} लिखें | | |
| 78 | Delete my workspace | मेरा वर्कस्पेस हटाएँ | | |
| 79 | Delete your workspace? | अपना वर्कस्पेस हटाएँ? | | |
| 80 | pOS deletes it in {n} days. Until then you can cancel from this screen. | pOS इसे {n} दिन में हटा देगा। तब तक आप इसी स्क्रीन से रद्द कर सकते हैं। | | |
| 81 | Cancel | रद्द करें | | |
| 82 | Delete | हटाएँ | | |
| 83 | Couldn't send your request. Try again. | आपका अनुरोध नहीं भेजा जा सका। फिर से कोशिश करें। | | |
| 84 | Couldn't cancel your request. Try again. | आपका अनुरोध रद्द नहीं हो सका। फिर से कोशिश करें। | | |
| 85 | Deletion request sent | खाता हटाने का अनुरोध भेज दिया गया | | |
| 86 | You can keep using pOS until your owner answers. | जब तक आपके मालिक जवाब नहीं देते, आप pOS इस्तेमाल करते रह सकते हैं। | | |
| 87 | You asked on {date}. Your owner hasn't answered yet. | आपने {date} को अनुरोध किया था। आपके मालिक ने अभी जवाब नहीं दिया है। | | |
| 88 | Request cancelled | अनुरोध रद्द हो गया | | |
| 89 | Cancel request | अनुरोध रद्द करें | | |
| 90 | Delete your account | अपना खाता हटाएँ | | |
| 91 | Your owner keeps rent and repair records for their accounts and taxes, so they stay with your owner under “Former tenant”. | आपके मालिक अपने हिसाब और टैक्स के लिए किराये और मरम्मत के रिकॉर्ड रखते हैं, इसलिए वे “पूर्व किरायेदार” के नाम से आपके मालिक के पास रहते हैं। | | |
| 92 | Your owner keeps repair, expense and meter records, so they stay with your owner under “Former staff member”. | आपके मालिक मरम्मत, खर्च और मीटर के रिकॉर्ड रखते हैं, इसलिए वे “पूर्व स्टाफ़ सदस्य” के नाम से आपके मालिक के पास रहते हैं। | | |
| 93 | Your owner declined your last request on {date}. Their reason is in your notifications. | आपके मालिक ने {date} को आपका पिछला अनुरोध नामंज़ूर किया। उनका कारण आपकी सूचनाओं में है। | | |
| 94 | Your owner approves it | आपके मालिक इसे मंज़ूर करते हैं | | |
| 95 | They see your request under More | उन्हें आपका अनुरोध "और" में दिखता है | | |
| 96 | Then your account is deleted | फिर आपका खाता हटा दिया जाता है | | |
| 97 | Your sign-in, devices, notifications and contact details | आपका साइन इन, डिवाइस, सूचनाएँ और संपर्क विवरण | | |
| 98 | Reason (optional) | कारण (ज़रूरी नहीं) | | |
| 99 | Moved out, changed jobs… | घर छोड़ दिया, नौकरी बदल ली… | | |
| 100 | Ask to delete my account | मेरा खाता हटाने का अनुरोध करें | | |
| 101 | Ask your owner to delete your account? | अपने मालिक से खाता हटाने का अनुरोध करें? | | |
| 102 | When they approve, you're signed out everywhere and can't undo it. | उनके मंज़ूर करते ही आप हर जगह से साइन आउट हो जाएँगे और इसे वापस नहीं किया जा सकता। | | |
| 103 | Send to owner | मालिक को भेजें | | |
| 104 | Request sent to your owner | अनुरोध आपके मालिक को भेज दिया गया | | |
| 105 | Staff | स्टाफ़ | | |
| 106 | Tenant | किरायेदार | | |
| 107 | Deleted | हटाया गया | | |
| 108 | Declined | नामंज़ूर | | |
| 109 | Waiting for you | आपके जवाब का इंतज़ार | | |
| 110 | Couldn't delete the account. Try again. | खाता नहीं हटाया जा सका। फिर से कोशिश करें। | | |
| 111 | Account deletion requests | खाता हटाने के अनुरोध | | |
| 112 | No requests | कोई अनुरोध नहीं | | |
| 113 | When a tenant or staff member asks to delete their account, it shows up here for you to approve or decline. | जब कोई किरायेदार या स्टाफ़ सदस्य अपना खाता हटाने को कहता है, तो वह अनुरोध यहाँ दिखता है, ताकि आप उसे मंज़ूर या नामंज़ूर कर सकें। | | |
| 114 | Approving deletes their sign-in and contact details now. Their rent and repair records stay, under “Former tenant” or “Former staff member”. | मंज़ूर करने पर उनका साइन इन और संपर्क विवरण अभी हटा दिया जाता है। उनके किराये और मरम्मत के रिकॉर्ड “पूर्व किरायेदार” या “पूर्व स्टाफ़ सदस्य” के नाम से बने रहते हैं। | | |
| 115 | Asked {date} | {date} को अनुरोध किया | | |
| 116 | Decline | नामंज़ूर करें | | |
| 117 | Answered | जवाब दिया गया | | |
| 118 | Answered requests are kept for 12 months. | जवाब दिए गए अनुरोध 12 महीने तक रखे जाते हैं। | | |
| 119 | Delete {name}'s account? | {name} का खाता हटाएँ? | | |
| 120 | Their sign-in, devices, notifications and contact details are deleted now. This can't be undone. | उनका साइन इन, डिवाइस, सूचनाएँ और संपर्क विवरण अभी हटा दिए जाएँगे। इसे वापस नहीं किया जा सकता। | | |
| 121 | Account deleted | खाता हटा दिया गया | | |
| 122 | Couldn't send your answer. Try again. | आपका जवाब नहीं भेजा जा सका। फिर से कोशिश करें। | | |
| 123 | Say why, so they know what to do next. | कारण बताएँ, ताकि उन्हें पता रहे कि आगे क्या करना है। | | |
| 124 | Request declined | अनुरोध नामंज़ूर किया गया | | |
| 125 | Decline request | अनुरोध नामंज़ूर करें | | |
| 126 | Send | भेजें | | |
| 127 | {name} sees this in their notifications. | {name} को यह उनकी सूचनाओं में दिखेगा। | | |
| 128 | Reason | कारण | | |
| 129 | For example: the deposit isn't settled yet | जैसे: जमा राशि का हिसाब अभी बाकी है | | |
| 130 | Download my data | मेरा डेटा डाउनलोड करें | | |
| 131 | Your data is downloaded | आपका डेटा डाउनलोड हो गया | | |
| 132 | Couldn't prepare your data. Try again. | आपका डेटा तैयार नहीं हो सका। फिर से कोशिश करें। | | |
| 133 | Owners delete their account in Settings → Privacy & security → Delete account. | मालिक अपना खाता सेटिंग्स → प्राइवेसी और सुरक्षा → खाता हटाएँ में जाकर हटाते हैं। | | |
| 134 | You've already asked. Your owner hasn't answered yet. | आप पहले ही अनुरोध कर चुके हैं। आपके मालिक ने अभी जवाब नहीं दिया है। | | |
| 135 | There's no open request to cancel. | रद्द करने के लिए कोई अनुरोध बाकी नहीं है। | | |
| 136 | Request not found. | शिकायत नहीं मिली। | | |
| 137 | This request has already been answered. | इस अनुरोध का जवाब पहले ही दिया जा चुका है। | | |
| 138 | Ask your owner to delete your account instead. | इसके बजाय अपने मालिक से खाता हटाने का अनुरोध करें। | | |
| 139 | There's no scheduled deletion to cancel. | रद्द करने के लिए कोई हटाना तय नहीं किया गया है। | | |
| 140 | That's a lot of downloads in an hour. Try again in a while. | एक घंटे में बहुत ज़्यादा डाउनलोड हो गए। थोड़ी देर बाद फिर कोशिश करें। | | |

### Sign-in, passwords and invite PINs

Errors people see when they are locked out. They must say what to do next. 126 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 141 | That email and password don't match. Check them and try again, or reset your password. | यह ईमेल और पासवर्ड मेल नहीं खाते। इन्हें जाँचकर फिर से कोशिश करें, या अपना पासवर्ड रीसेट करें। | | |
| 142 | Your email isn't confirmed yet. Open the link we sent you, or we can send a new one. | आपके ईमेल की अभी पुष्टि नहीं हुई है। हमारा भेजा लिंक खोलें, या हम नया लिंक भेज सकते हैं। | | |
| 143 | This email already has a pOS account. Sign in instead, or reset your password if you've forgotten it. | इस ईमेल का pOS खाता पहले से है। इसके बजाय साइन इन करें, या पासवर्ड भूल गए हों तो उसे रीसेट करें। | | |
| 144 | Too many tries for now. Wait a minute, then try again. | अभी बहुत बार कोशिश हो चुकी है। एक मिनट रुककर फिर से कोशिश करें। | | |
| 145 | We've sent several emails to this address already. Wait a minute before asking for another. | इस पते पर हम पहले ही कई ईमेल भेज चुके हैं। दूसरा माँगने से पहले एक मिनट रुकें। | | |
| 146 | Choose a stronger password: 8 or more characters that aren't easy to guess. | ज़्यादा मज़बूत पासवर्ड चुनें: 8 या ज़्यादा अक्षर, जिनका अंदाज़ा लगाना आसान न हो। | | |
| 147 | That's your current password. Choose a new one. | यह आपका मौजूदा पासवर्ड है। कोई नया चुनें। | | |
| 148 | This link has expired or has already been used. We can send you a new one. | यह लिंक खत्म हो गया है या पहले ही इस्तेमाल हो चुका है। हम आपको नया लिंक भेज सकते हैं। | | |
| 149 | This page has been open too long and your link has expired. We can send you a new one. | यह पेज बहुत देर से खुला है और आपका लिंक खत्म हो गया है। हम आपको नया लिंक भेज सकते हैं। | | |
| 150 | New sign-ups are closed right now. If you were invited, open the invite link the owner sent you. | अभी नए खाते नहीं बन रहे हैं। अगर आपको न्योता मिला है, तो मालिक का भेजा न्योता लिंक खोलें। | | |
| 151 | You're offline. Connect to the internet, then try again. | आप ऑफ़लाइन हैं। इंटरनेट से जुड़ें, फिर से कोशिश करें। | | |
| 152 | Couldn't reach pOS. Check your connection and try again. | pOS से संपर्क नहीं हो पाया। अपना कनेक्शन जाँचें और फिर से कोशिश करें। | | |
| 153 | Sign-in isn't available right now. Try again in a few minutes. | साइन इन अभी उपलब्ध नहीं है। कुछ मिनट बाद फिर से कोशिश करें। | | |
| 154 | Something went wrong on our side. Try again in a moment. | हमारी तरफ़ से कुछ गड़बड़ हुई। थोड़ी देर में फिर से कोशिश करें। | | |
| 155 | Sign in instead | इसके बजाय साइन इन करें | | |
| 156 | Send a new confirmation link | पुष्टि का नया लिंक भेजें | | |
| 157 | Send me a new link | मुझे नया लिंक भेजें | | |
| 158 | Try again | फिर से कोशिश करें | | |
| 159 | Enter your name. | अपना नाम लिखें। | | |
| 160 | Enter your email address. | अपना ईमेल पता दर्ज करें। | | |
| 161 | Enter a valid email address, like name@example.com. | सही ईमेल पता दर्ज करें, जैसे name@example.com। | | |
| 162 | Enter your email above, then tap Forgot password. | ऊपर अपना ईमेल दर्ज करें, फिर "पासवर्ड भूल गए" दबाएँ। | | |
| 163 | Enter your password. | अपना पासवर्ड दर्ज करें। | | |
| 164 | Use at least 8 characters. | कम से कम 8 अक्षर रखें। | | |
| 165 | The two passwords don't match. | दोनों पासवर्ड मेल नहीं खाते। | | |
| 166 | Type your new password again. | अपना नया पासवर्ड फिर से लिखें। | | |
| 167 | Caps Lock is on. | Caps Lock चालू है। | | |
| 168 | Enter your current password. | अपना मौजूदा पासवर्ड लिखें। | | |
| 169 | That isn't your current password. Check it and try again. | यह आपका मौजूदा पासवर्ड नहीं है। इसे जाँचकर फिर से कोशिश करें। | | |
| 170 | The new passwords don't match. | नए पासवर्ड मेल नहीं खाते। | | |
| 171 | Enter the 6-digit PIN the owner gave you. | मालिक का दिया 6 अंकों का PIN दर्ज करें। | | |
| 172 | That PIN doesn't match. Check it with the owner and try again. | यह PIN मेल नहीं खाता। मालिक से जाँचकर फिर से कोशिश करें। | | |
| 173 | This invite is locked after too many wrong PINs. Ask the owner for a new one. | कई बार गलत PIN डालने से यह न्योता बंद हो गया है। मालिक से नया न्योता माँगें। | | |
| 174 | This invite link isn't valid. Check that you opened the full link the owner sent you. | यह न्योता लिंक सही नहीं है। देखें कि आपने मालिक का भेजा पूरा लिंक खोला है। | | |
| 175 | This invite has already been used. If that was you, sign in. | यह न्योता पहले ही इस्तेमाल हो चुका है। अगर वह आप थे, तो साइन इन करें। | | |
| 176 | This invite has expired. Ask the owner to send you a new one. | इस न्योते की समय-सीमा खत्म हो गई है। मालिक से नया न्योता भेजने को कहें। | | |
| 177 | This invite isn't linked to a tenant yet. Ask the owner to send you a new one. | यह न्योता अभी किसी किरायेदार से जुड़ा नहीं है। मालिक से नया न्योता भेजने को कहें। | | |
| 178 | This account is already set up in pOS. Sign in with a different email to accept this invite. | यह खाता pOS में पहले से सेट है। यह न्योता स्वीकार करने के लिए दूसरे ईमेल से साइन इन करें। | | |
| 179 | Someone has already joined as this tenant. Ask the owner for help. | इस किरायेदार के रूप में कोई पहले ही जुड़ चुका है। मदद के लिए मालिक से पूछें। | | |
| 180 | That PIN doesn't match. 1 try left. | यह PIN मेल नहीं खाता। 1 कोशिश बाकी है। | | |
| 181 | That PIN doesn't match. {n} tries left. | यह PIN मेल नहीं खाता। {n} कोशिशें बाकी हैं। | | |
| 182 | 8+ characters | 8+ अक्षर | | |
| 183 | Required | ज़रूरी | | |
| 184 | We sent another email | हमने एक और ईमेल भेजा है | | |
| 185 | You're offline | आप ऑफ़लाइन हैं | | |
| 186 | Try again in {time} | {time} बाद फिर से कोशिश करें | | |
| 187 | Sign in | साइन इन करें | | |
| 188 | Create account | खाता बनाएँ | | |
| 189 | Sign in or create account | साइन इन करें या खाता बनाएँ | | |
| 190 | Name | नाम | | |
| 191 | Your full name | आपका पूरा नाम | | |
| 192 | Email | email | | |
| 193 | you@example.com | you@example.com | | |
| 194 | Forgot password? Resend in {time} | पासवर्ड भूल गए? {time} में फिर भेजें | | |
| 195 | Forgot password? | पासवर्ड भूल गए? | | |
| 196 | Check your email | अपना ईमेल देखें | | |
| 197 | Password | पासवर्ड | | |
| 198 | Hide password | पासवर्ड छिपाएँ | | |
| 199 | Show password | पासवर्ड दिखाएँ | | |
| 200 | Hide | छिपाएँ | | |
| 201 | Show | दिखाएँ | | |
| 202 | (done) | (पूरा हुआ) | | |
| 203 | We sent a confirmation link to {email}. Open it to finish creating your account. | हमने {email} पर पुष्टि का लिंक भेजा है। खाता बनाना पूरा करने के लिए उसे खोलें। | | |
| 204 | If {email} has a pOS account, we've sent it a link to choose a new password. | अगर {email} का pOS खाता है, तो हमने उस पर नया पासवर्ड चुनने का लिंक भेज दिया है। | | |
| 205 | It can take a minute to arrive. Not there? Check your spam or promotions folder. | ईमेल आने में एक मिनट लग सकता है। नहीं मिला? स्पैम या प्रमोशन फ़ोल्डर देखें। | | |
| 206 | Resend in {time} | {time} में फिर भेजें | | |
| 207 | Resend email | ईमेल फिर से भेजें | | |
| 208 | Change email | ईमेल बदलें | | |
| 209 | Use a different email | दूसरा ईमेल इस्तेमाल करें | | |
| 210 | Back to sign in | साइन इन पर वापस जाएँ | | |
| 211 | If {email} has a pOS account, a new link is on its way. | अगर {email} का pOS खाता है, तो नया लिंक भेजा जा रहा है। | | |
| 212 | Join · pOS | जुड़ें · pOS | | |
| 213 | This link isn't valid | यह लिंक सही नहीं है | | |
| 214 | Check that you opened the full link the owner sent you. | जाँचें कि आपने मालिक का भेजा पूरा लिंक खोला है। | | |
| 215 | Couldn't open your invite | आपका न्योता नहीं खुल पाया | | |
| 216 | Already used | पहले ही इस्तेमाल हो चुका | | |
| 217 | This invite has been accepted. If that was you, just sign in. | यह न्योता स्वीकार हो चुका है। अगर वह आप थे, तो बस साइन इन करें। | | |
| 218 | This invite has expired | इस न्योते की अवधि खत्म हो गई है | | |
| 219 | Invites last 7 days. Ask the owner to send you a new one. | न्योते 7 दिन चलते हैं। मालिक से नया न्योता भेजने को कहें। | | |
| 220 | Too many wrong PINs | बहुत बार गलत PIN | | |
| 221 | For your safety this invite is locked. Ask the owner for a new one. | आपकी सुरक्षा के लिए यह न्योता लॉक कर दिया गया है। मालिक से नया न्योता माँगें। | | |
| 222 | Go to sign in | साइन इन पर जाएँ | | |
| 223 | 6-digit PIN | 6 अंकों का PIN | | |
| 224 | Continue | आगे बढ़ें | | |
| 225 | The owner shares the PIN separately from the link, by phone or in person. | मालिक PIN लिंक से अलग, फ़ोन पर या मिलकर बताते हैं। | | |
| 226 | PIN accepted. Now create your account, or sign in if you already have one. | PIN सही है। अब अपना खाता बनाएँ, या खाता पहले से है तो साइन इन करें। | | |
| 227 | Setting up your account… | आपका खाता तैयार हो रहा है… | | |
| 228 | You're signed in as {email}. | आप {email} के रूप में साइन इन हैं। | | |
| 229 | Sign in with a different account | किसी दूसरे खाते से साइन इन करें | | |
| 230 | Hi {value} | नमस्ते {value} | | |
| 231 | You're invited | आपको न्योता मिला है | | |
| 232 | Opening your invite… | आपका न्योता खुल रहा है… | | |
| 233 | Invite link | न्योता लिंक | | |
| 234 | {value} invited you to pOS {roleText}. | {value} ने आपको pOS पर {roleText} न्योता दिया है। | | |
| 235 | The owner | मालिक | | |
| 236 | Enter your invite PIN | अपना न्योता PIN लिखें | | |
| 237 | Confirm password | पासवर्ड दोबारा लिखें | | |
| 238 | Type it again | दोबारा लिखें | | |
| 239 | Password updated | पासवर्ड बदल गया | | |
| 240 | New password | नया पासवर्ड | | |
| 241 | Choose a new password for your pOS account. | अपने pOS खाते के लिए नया पासवर्ड चुनें। | | |
| 242 | Save password | पासवर्ड सेव करें | | |
| 243 | Rent that tracks itself | किराया, अपने आप हिसाब में | | |
| 244 | Monthly charges, part payments and overdue alerts, without a spreadsheet. | मासिक शुल्क, आंशिक भुगतान और बकाया अलर्ट, बिना किसी स्प्रेडशीट के। | | |
| 245 | UPI in one tap | UPI बस एक टैप में | | |
| 246 | Tenants pay from any UPI app. You confirm it, and the ledger updates. | किरायेदार किसी भी UPI ऐप से चुकाते हैं। आप पुष्टि करते हैं, और खाता अपडेट हो जाता है। | | |
| 247 | Repairs with photos | फ़ोटो के साथ मरम्मत | | |
| 248 | Tenants report problems. Your caretaker updates them as work happens. | किरायेदार समस्या बताते हैं। काम होते-होते आपका केयरटेकर उसे अपडेट करता है। | | |
| 249 | pOS · Rent, tenants and requests | pOS · किराया, किरायेदार और शिकायतें | | |
| 250 | An apartment building beside a phone showing rent paid by UPI | एक अपार्टमेंट बिल्डिंग और उसके पास एक फ़ोन, जिस पर UPI से किराया भुगतान दिख रहा है | | |
| 251 | OS | OS | | |
| 252 | Your rental properties, rent and tenants, all in one calm place. | आपकी किराये की प्रॉपर्टी, किराया और किरायेदार, सब एक ही आसान जगह पर। | | |
| 253 | Sign in or create your account | साइन इन करें या अपना खाता बनाएँ | | |
| 254 | Tenants and staff: open the invite link the owner sent you, then enter your PIN. | किरायेदार और स्टाफ़: मालिक का भेजा न्योता लिंक खोलें, फिर अपना PIN लिखें। | | |
| 255 | Too many wrong PINs. Ask for a new invite. | बहुत बार गलत PIN डाला गया। नया न्योता माँगें। | | |
| 256 | This invite link isn't valid. | यह न्योता लिंक सही नहीं है। | | |
| 257 | This invite has already been used. | यह न्योता पहले ही इस्तेमाल हो चुका है। | | |
| 258 | This invite has expired. Ask for a new one. | इस न्योते की समय-सीमा खत्म हो गई है। नया न्योता माँगें। | | |
| 259 | Too many PIN attempts. Wait a few minutes and try again. | बहुत बार PIN डाला गया। कुछ मिनट रुककर फिर कोशिश करें। | | |
| 260 | Sign-in checks are temporarily unavailable. | साइन-इन की जाँच अभी कुछ समय के लिए उपलब्ध नहीं है। | | |
| 261 | Too many invites. Try again later. | बहुत ज़्यादा न्योते हो गए। बाद में फिर कोशिश करें। | | |
| 262 | Invites are temporarily unavailable. | न्योते अभी कुछ समय के लिए उपलब्ध नहीं हैं। | | |
| 263 | Choose who you're inviting. | चुनें कि आप किसे न्योता दे रहे हैं। | | |
| 264 | Choose a tenant. | किरायेदार चुनें। | | |
| 265 | Enter the staff member's name. | स्टाफ़ सदस्य का नाम लिखें। | | |
| 266 | Invite not found. | न्योता नहीं मिला। | | |

### First-run setup

The first screen a new owner fills in. 19 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 267 | Welcome to pOS | pOS में आपका स्वागत है | | |
| 268 | Set up your workspace | अपना वर्कस्पेस सेट करें | | |
| 269 | You'll be the owner. You can invite tenants and a caretaker next. | आप मालिक होंगे। अगले चरण में किरायेदारों और केयरटेकर को न्योता दे सकते हैं। | | |
| 270 | About you | आपके बारे में | | |
| 271 | Tenants pay rent to this UPI ID. You can change it any time in Settings. | किरायेदार इसी UPI ID पर किराया देते हैं। इसे कभी भी सेटिंग्स में बदल सकते हैं। | | |
| 272 | Phone | फ़ोन | | |
| 273 | UPI ID | UPI ID | | |
| 274 | name@okhdfcbank | name@okhdfcbank | | |
| 275 | How do you want to start? | आप कैसे शुरू करना चाहते हैं? | | |
| 276 | Explore with sample data | सैंपल डेटा के साथ देखें | | |
| 277 | Two properties, six tenants, rent in every state and a few requests. Edit or delete anything later. | दो प्रॉपर्टी, छह किरायेदार, किराये की हर स्थिति और कुछ शिकायतें। बाद में कुछ भी बदलें या हटाएँ। | | |
| 278 | Start empty | खाली शुरू करें | | |
| 279 | Add your own properties, units and tenants. | अपनी प्रॉपर्टी, यूनिट और किरायेदार जोड़ें। | | |
| 280 | Use a different account | दूसरा खाता इस्तेमाल करें | | |
| 281 | Here to pay rent or help as staff? Open the invite link the owner sent you instead. | किराया देने या स्टाफ़ के रूप में मदद करने आए हैं? इसके बजाय मालिक का भेजा न्योता लिंक खोलें। | | |
| 282 | By continuing you agree to the Terms of use and the Privacy policy. | आगे बढ़ने पर आप इस्तेमाल की शर्तों और निजता नीति से सहमत होते हैं। | | |
| 283 | Couldn't set up your account. Try again. | आपका खाता सेट नहीं हो सका। फिर से कोशिश करें। | | |
| 284 | You're offline. Connect to the internet to set up your workspace. | आप ऑफ़लाइन हैं। अपना वर्कस्पेस सेट करने के लिए इंटरनेट से जुड़ें। | | |
| 285 | The sample data couldn't be added, so your workspace starts empty. Add your first property from More. | सैंपल डेटा नहीं जुड़ सका, इसलिए आपका वर्कस्पेस खाली शुरू हो रहा है। अपनी पहली प्रॉपर्टी "और" में जाकर जोड़ें। | | |

### Feedback and error reports

What people are told about what is sent and kept. 15 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 286 | Something went wrong | कुछ गड़बड़ हो गई | | |
| 287 | Something went wrong. | कुछ गड़बड़ हो गई। | | |
| 288 | Something went wrong. Please try again. | कुछ गड़बड़ हो गई। कृपया फिर कोशिश करें। | | |
| 289 | Something went wrong on our side. Please try again. | हमारी तरफ़ से कुछ गड़बड़ हो गई। कृपया फिर कोशिश करें। | | |
| 290 | Send feedback | सुझाव भेजें | | |
| 291 | It goes to the team that runs this pOS site, with the app version and device type. Don't include passwords or bank details. Feedback is kept for 12 months. | यह ऐप वर्शन और डिवाइस के प्रकार के साथ उस टीम को जाता है जो यह pOS साइट चलाती है। इसमें पासवर्ड या बैंक विवरण न लिखें। सुझाव 12 महीने तक रखे जाते हैं। | | |
| 292 | Your feedback | आपका सुझाव | | |
| 293 | Thanks, your feedback was sent | धन्यवाद, आपका सुझाव भेज दिया गया | | |
| 294 | Couldn't send your feedback. Try again. | आपका सुझाव नहीं भेजा जा सका। फिर से कोशिश करें। | | |
| 295 | Feedback can't be sent right now. Try again in a few minutes. | अभी सुझाव नहीं भेजा जा सकता। कुछ मिनट बाद फिर से कोशिश करें। | | |
| 296 | Report too large. | रिपोर्ट बहुत बड़ी है। | | |
| 297 | Bad report. | रिपोर्ट सही नहीं है। | | |
| 298 | Write a few words first. | पहले कुछ शब्द लिखें। | | |
| 299 | That's a bit long. Keep it under 2,000 characters. | यह थोड़ा लंबा है। इसे 2,000 अक्षरों से कम रखें। | | |
| 300 | Thanks, we've had several messages from you this hour. Try again later. | धन्यवाद, इस घंटे आपके कई संदेश आ चुके हैं। बाद में फिर कोशिश करें। | | |

### When the AI reader is busy

Shown instead of a scan result. 5 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 301 | The photo reader is busy right now. Type the number from the meter. | फ़ोटो पढ़ने वाला अभी व्यस्त है। मीटर का नंबर खुद लिखें। | | |
| 302 | The bill reader is busy right now. Fill in the details yourself. | बिल पढ़ने वाला अभी व्यस्त है। विवरण खुद भरें। | | |
| 303 | The screenshot reader is busy right now. Fill in the details yourself. | स्क्रीनशॉट पढ़ने वाला अभी व्यस्त है। विवरण खुद भरें। | | |
| 304 | When the reader is busy | जब पढ़ने वाला व्यस्त हो | | |
| 305 | If the payment, bill or meter reader is busy, pOS says so and leaves the form ready for you to fill in. | अगर भुगतान, बिल या मीटर पढ़ने वाला व्यस्त हो, तो pOS यह बता देता है और फ़ॉर्म आपके भरने के लिए तैयार रखता है। | | |

### Release notes (What's new)

Shown once after the launch update, and in Settings → Help & support → What's new. 35 strings.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| 306 | pOS is here | pOS आ गया है | | |
| 307 | Rent, tenants, UPI payments, receipts and maintenance in one installable app, on your phone or your laptop. | किराया, किरायेदार, UPI भुगतान, रसीदें और मरम्मत, सब एक इंस्टॉल होने वाले ऐप में, आपके फ़ोन या लैपटॉप पर। | | |
| 308 | Rent and UPI payments | किराया और UPI भुगतान | | |
| 309 | Track rent each month, confirm UPI payments and share receipts on WhatsApp. Payment QR codes show the amount and the payment note right under the code. | हर महीने का किराया देखें, UPI भुगतान की पुष्टि करें और रसीदें WhatsApp पर भेजें। भुगतान QR कोड के ठीक नीचे रकम और भुगतान नोट दिखते हैं। | | |
| 310 | UPI requests | UPI अनुरोध | | |
| 311 | Open any month that's due and tap Request by UPI to send the tenant a QR card for the exact amount, with your UPI ID and a payment link, straight to WhatsApp. | बकाया किसी भी महीने को खोलें और UPI से माँगें पर टैप करें: किरायेदार को सही राशि का QR कार्ड, आपकी UPI ID और भुगतान लिंक के साथ, सीधे WhatsApp पर चला जाता है। | | |
| 312 | Scan a payment screenshot | भुगतान का स्क्रीनशॉट स्कैन करें | | |
| 313 | Share a screenshot from WhatsApp or a UPI app and the amount, date, payer and UTR fill in as they're read. Meter photos and bills fill in the same way. | WhatsApp या किसी UPI ऐप से स्क्रीनशॉट शेयर करें, और रकम, तारीख़, भुगतान करने वाला और UTR पढ़ते-पढ़ते भर जाते हैं। मीटर की फ़ोटो और बिल भी ऐसे ही भरते हैं। | | |
| 314 | A calm Home | शांत होम | | |
| 315 | Home is grouped into Needs you now, This month and Insights. Fold a band away and pOS keeps a one-line summary in view, with the next 7 days in a week strip. | होम तीन हिस्सों में बँटा है: अभी आपकी ज़रूरत, इस महीने और इनसाइट्स। किसी हिस्से को समेटें तो pOS उसका एक लाइन का सार दिखाता रहता है, और अगले 7 दिन एक हफ़्ते की पट्टी में दिखते हैं। | | |
| 316 | Rent calendar | किराया कैलेंडर | | |
| 317 | Every due date and promised payment for the month, colour-coded by status. Tap a day to see who's due, or use the arrow keys and Page Up/Page Down on a computer. | महीने की हर देय तारीख़ और वादा किया गया हर भुगतान, स्थिति के हिसाब से रंगों में। किसी दिन पर टैप करके देखें किसका बाकी है, या कंप्यूटर पर ऐरो कीज़ और Page Up/Page Down इस्तेमाल करें। | | |
| 318 | Daily collection round | दैनिक वसूली राउंड | | |
| 319 | Start from Home or Rent to chase everyone due today in order of urgency, filter by property or urgency, edit drafts on the spot and finish with a shareable summary. | होम या किराया से शुरू करके ज़रूरत के क्रम में आज के सभी बकाये देखें, प्रॉपर्टी या प्राथमिकता से फ़िल्टर करें, ड्राफ़्ट यहीं बदलें और दिन का सारांश शेयर करें। | | |
| 320 | Promises, follow-ups and on-time streaks | वादे, फ़ॉलो-अप और समय पर भुगतान का सिलसिला | | |
| 321 | Log promises, calls, visits or snoozes from any charge, round card or tenant page, and see each tenant's on-time score and streak. Tenants see their streak on History. | किसी भी चार्ज, राउंड कार्ड या किरायेदार के पेज से वादे, कॉल, विज़िट या स्नूज़ दर्ज करें, और हर किरायेदार का समय पर भुगतान स्कोर और सिलसिला देखें। किरायेदार अपना सिलसिला इतिहास में देखते हैं। | | |
| 322 | Smart WhatsApp reminders | स्मार्ट WhatsApp रिमाइंडर | | |
| 323 | Reminders adapt to each month (upcoming heads-ups, missed-promise nudges and overdue follow-ups) and can be edited or copied before sending. | रिमाइंडर हर महीने के हिसाब से बदलते हैं (आने वाले भुगतान की सूचना, टूटे वादे की याद और बकाया फ़ॉलो-अप), और भेजने से पहले इन्हें बदला या कॉपी किया जा सकता है। | | |
| 324 | Bulk Rent actions & quick commands | एक साथ किराया एक्शन और तेज़ कमांड | | |
| 325 | Select several unpaid months to remind, log promises, mark cash received or waive late fees together, or type “promise Ravi” in Quick search. | कई बकाया महीने चुनकर एक साथ याद दिलाएँ, वादे दर्ज करें, नकद मिला दर्ज करें या लेट फ़ीस माफ़ करें, या क्विक सर्च में “promise Ravi” लिखें। | | |
| 326 | Requests | शिकायतें | | |
| 327 | Tenants report repairs with photos; staff pick them up and close them. | किरायेदार फ़ोटो के साथ मरम्मत बताते हैं; स्टाफ़ उन्हें लेकर पूरा करता है। | | |
| 328 | Financial years, tax and TDS | वित्त वर्ष, टैक्स और TDS | | |
| 329 | Pick a financial year in Reports to see rent by tenant for HRA, income from house property and TDS under 194-IB. All of it is in the CSV too. | HRA के लिए किरायेदार अनुसार किराया, मकान संपत्ति से आय और 194-IB के तहत TDS देखने के लिए रिपोर्ट में वित्त वर्ष चुनें। यह सब CSV में भी है। | | |
| 330 | Typos caught before they're saved | सेव होने से पहले ही गलतियाँ पकड़ी जाती हैं | | |
| 331 | Amounts, mobile numbers, UPI IDs, UTRs and dates are checked as you type them. A UTR used before or a second tenant, unit or property with the same name asks for a second look instead of being saved twice. | रकम, मोबाइल नंबर, UPI ID, UTR और तारीखें लिखते समय ही जाँची जाती हैं। पहले इस्तेमाल हुआ UTR या उसी नाम का दूसरा किरायेदार, यूनिट या प्रॉपर्टी दो बार सेव होने के बजाय एक बार फिर देखने को कहता है। | | |
| 332 | Sign-in problems explained | साइन इन की दिक्कतें साफ़ शब्दों में | | |
| 333 | A wrong or weak password, a used invite or a wrong PIN is explained under the field it belongs to, with the tries left or how long to wait. | गलत या कमज़ोर पासवर्ड, पहले इस्तेमाल हो चुका न्योता या गलत PIN उसी फ़ील्ड के नीचे समझाया जाता है, साथ में बची हुई कोशिशें या कितनी देर रुकना है। | | |
| 334 | Settings → Privacy & security saves a copy of what pOS holds about you. Owners also get their full workspace backup. | सेटिंग्स → प्राइवेसी और सुरक्षा से pOS के पास आपके बारे में मौजूद जानकारी की कॉपी सेव होती है। मालिकों को उनके पूरे वर्कस्पेस का बैकअप भी मिलता है। | | |
| 335 | Owners delete their workspace in Settings → Privacy & security, with 14 days to change their mind. Tenants and staff ask their owner, who approves or declines with a reason. | मालिक सेटिंग्स → प्राइवेसी और सुरक्षा में अपना वर्कस्पेस हटाते हैं, और 14 दिन तक अपना फ़ैसला बदल सकते हैं। किरायेदार और स्टाफ़ अपने मालिक से अनुरोध करते हैं, जो उसे मंज़ूर करते हैं या वजह बताकर मना करते हैं। | | |
| 336 | Tell the team what's confusing, broken or missing from Settings → Help & support. App errors are reported with emails, phone numbers and UPI IDs removed. | सेटिंग्स → मदद और सहायता से टीम को बताएँ कि क्या उलझाने वाला है, क्या खराब है या क्या कमी है। ऐप की गड़बड़ियाँ ईमेल, फ़ोन नंबर और UPI ID हटाकर भेजी जाती हैं। | | |
| 337 | Made for every screen | हर स्क्रीन के लिए बना | | |
| 338 | Big buttons and iOS-style motion on phones, and on laptops and tablets a side rail with two columns on every screen. | फ़ोन पर बड़े बटन और iOS जैसी हलचल, और लैपटॉप व टैबलेट पर साइड रेल के साथ हर स्क्रीन पर दो कॉलम। | | |
| 339 | Works offline | ऑफ़लाइन भी चलता है | | |
| 340 | Entries saved without a connection are sent as soon as you're back online, and updates download only what changed. | बिना इंटरनेट के सहेजी गई एंट्री ऑनलाइन होते ही भेज दी जाती हैं, और अपडेट में सिर्फ़ बदला हुआ हिस्सा डाउनलोड होता है। | | |

## Added on 22 December 2026

The Automations screen had no Hindi for these texts. The last one appears only on copies of pOS that run on sample data.

| # | English | Hindi | OK? | Suggested Hindi |
| - | - | - | - | - |
| A1 | Add meter bills to rent | मीटर बिल किराये में जोड़ें | | |
| A2 | Readings you save add their bill to that month's rent. Staff readings wait for your approval first | आपकी सेव की गई रीडिंग का बिल उसी महीने के किराये में जुड़ जाता है। स्टाफ़ की रीडिंग पहले आपकी मंज़ूरी का इंतज़ार करती है | | |
| A3 | Rent reminder queue | किराया रिमाइंडर की सूची | | |
| A4 | Lines up one-tap WhatsApp reminders before and after the due date | देय तारीख से पहले और बाद के लिए एक टैप वाले WhatsApp रिमाइंडर तैयार करता है | | |
| A5 | Receipt for every payment | हर भुगतान की रसीद | | |
| A6 | Issues a numbered PDF receipt the moment a payment is confirmed | भुगतान की पुष्टि होते ही नंबर वाली PDF रसीद बनाता है | | |
| A7 | Tenants can pay several months at once, including months ahead (never past the lease end) | किरायेदार एक साथ कई महीनों का किराया दे सकते हैं, आगे के महीनों का भी (लीज़ खत्म होने के बाद का नहीं) | | |
| A8 | Reminds you before a lease ends, and flags leases that ran past their end date | लीज़ खत्म होने से पहले आपको याद दिलाता है और तारीख निकल चुकी लीज़ को चिह्नित करता है | | |
| A9 | Pro-rate move-in and move-out | आने और जाने के महीने का दिनों के हिसाब से किराया | | |
| A10 | Charges only the days lived in during the first and last month | पहले और आखिरी महीने में सिर्फ़ रहने के दिनों का किराया लेता है | | |
| A11 | Late fees | लेट फ़ीस | | |
| A12 | Adds a late fee to rent that is still unpaid after the grace period. You can waive any fee | छूट की अवधि के बाद भी बकाया किराये पर लेट फ़ीस जोड़ता है। आप कोई भी फ़ीस माफ़ कर सकते हैं | | |
| A13 | Logs society maintenance, taxes and other regular bills on their due date | सोसाइटी मेंटेनेंस, टैक्स और दूसरे नियमित बिल उनकी देय तारीख पर दर्ज करता है | | |
| A14 | Made-up tenants and payments, safe to change. Choose a role, and sign out to try another. | नकली किरायेदार और भुगतान, बेझिझक बदलें। एक भूमिका चुनें; दूसरी आज़माने के लिए साइन आउट करें। | | |
