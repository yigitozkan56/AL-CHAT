# ALCHAT Web MVP

Vite + Vanilla JS, Firebase (Auth ve Firestore), Web Crypto API (SHA-256 + AES-GCM), IndexedDB, Google Drive REST API (`appDataFolder`) ve WebRTC kullanilarak gelistirilmis mesajlasma, sesli ve goruntulu arama prototipi.

---

## Gereksinimler

- Node.js (v18 veya uzeri onerilir)
- npm

---

## Kurulum ve Calistirma

Projeyi klonlayip bagimliliklari yukleyin ve gelistirme sunucusunu baslatin:

```bash
git clone https://github.com/yigitozkan56/AL-chat.git
cd AL-chat
npm install
npm run dev
```

Uygulama varsayilan olarak `http://localhost:5173` adresinde acilir.

### Diger Komutlar

Production derlemesi almak icin:

```bash
npm run build
```

Derlenen uygulamayi onizlemek icin:

```bash
npm run preview
```

---

## 1. Firebase Kurulumu

1. [Firebase Console](https://console.firebase.google.com/) uzerinden bir proje olusturun.
2. Bir **Web App** ekleyin, `firebaseConfig` nesnesini kopyalayin ve `src/firebase-config.js` dosyasindaki yapilandirmayi kendi projenize gore guncelleyin.
3. **Authentication -> Sign-in method** bolumunden asagidaki giris yontemlerini etkinlestirin:
   - **Google**
   - **Email/Password**
   - **Phone** (gercek SMS olmadan test etmek icin *Phone numbers for testing* altina ornegin `+16505553434` numarasi ve `123456` OTP kodu ekleyebilirsiniz).
4. **Authentication -> Settings -> Authorized domains** altinda `localhost` adresinin ekli oldugundan emin olun.
5. Bir **Firestore Database** olusturun ve projedeki `firestore.rules` kurallarini yayinlayin (veya hizli yerel test icin test modunu kullanin).

---

## 2. Google Drive API Kurulumu (`appDataFolder`)

1. Firebase ile bagli olan projenin [Google Cloud Console](https://console.cloud.google.com/) sayfasini acin.
2. **APIs & Services -> Library** bolumunden **Google Drive API** aratin ve **Enable** secenegine tiklayin.
3. **Google Auth Platform / OAuth consent screen** ayarlarini yapin:
   - `https://www.googleapis.com/auth/drive.appdata` kapsamini (scope) ekleyin.
   - Uygulama **Testing** durumundayken test edeceginiz Google hesaplarini **Audience -> Test users** altina ekleyin.
4. **Clients** altindaki Firebase tarafindan olusturulan Web client icinde **Authorized JavaScript origins** listesinde `http://localhost:5173` adresinin bulundugunu dogrulayin.

---

## 3. Iki Sekmeli Test Rehberi

`http://localhost:5173` adresini ayni tarayicida **iki farkli sekmede** acarak test edebilirsiniz (`browserSessionPersistence`, `sessionStorage` ve kullanici bazli IndexedDB sayesinde iki sekme birbirinden bagimsiz calisir).

1. **Giris Yapma (Sekme 1 ve Sekme 2):**
   - Her iki sekmede farkli hesaplarla giris yapin. Hesaplar sol taraftaki kullanici listesinde gorunecektir.
2. **Anlik Mesajlasma:**
   - Her sekmeden karsi kullaniciyi secin.
   - Gonderilen mesajlar AES-GCM ile sifrelenir, yerel IndexedDB'ye (`alchat_db_<uid>`) yazilir ve Firestore `ephemeral_messages` uzerinden iletildikten sonra karsi tarafca alindiginda Firestore dokumani silinir.
3. **Google Drive Yedekleme ve Geri Yukleme:**
   - Email veya telefon ile giris yaptiysaniz ust bardan Google hesabini baglayarak `drive.appdata` izni verin.
   - **Backup to Drive** ile sohbet yedegini `appDataFolder` alanina yukleyebilir, **Restore from Drive** ile geri yukleyebilirsiniz.
4. **Sesli ve Goruntulu Arama (WebRTC):**
   - Sekme 1'den sesli veya goruntulu arama baslatin ve Sekme 2'den kabul edin.
   - Sinyallesme `calls/{callId}` uzerinden yapilir ve baglanti kuruldugunda ilgili Firestore dokumani temizlenir.
