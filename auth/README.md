# Uşak 2027 GitHub girişi

Cloudflare Worker GitHub App ile giriş dönüşünü işler. GitHub’dan doğrulanan `SezerSipahi` hesabı yönetimi açabilir. GitHub erişim belirteci Worker içinde kalır. Tarayıcıdaki yönetim oturumu en fazla bir saat geçerlidir.

## Cloudflare Worker kurulumu

1. Cloudflare’daki **Workers & Pages** bölümünde bir Worker oluşturun. GitHub deposuna bağlayarak bu kodun yer aldığı dalı seçin. Kök dizini `auth`, dağıtım komutunu `npx wrangler deploy` yapın. Wrangler ile dağıtıyorsanız `auth` klasöründen `npx wrangler deploy` çalıştırın.
2. Worker’ın HTTPS adresini kaydedin. Örnek adres `https://usak-2027-auth.example.workers.dev`.
3. GitHub hesap ayarlarındaki **Developer settings → GitHub Apps → New GitHub App** bölümünde bir uygulama oluşturun. **Homepage URL** için `https://sezersipahi.github.io/Social-Policies/` girin. **Callback URL** için Worker adresinin sonuna `/auth/callback` ekleyin. Webhook’u devre dışı bırakın. **Repository permissions → Contents** iznini **Read and write** yapın. Uygulamayı kendi hesabınıza ve yalnızca `Social-Policies` deposuna kurun.
4. Worker’ın **Settings → Variables and Secrets** bölümünde `AUTH_ORIGIN` değişkenine Worker adresini son eğik çizgi olmadan, `GITHUB_CLIENT_ID` değişkenine GitHub App’in **Client ID** değerini girin. `GITHUB_CLIENT_SECRET` değerini **Secret** olarak ekleyin. `SESSION_KEY` için 32 rastgele baytın Base64url kodlamasını da **Secret** olarak ekleyin.

```sh
node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64url"))'
```

Worker adresindeki `/health` isteği yapılandırma tamamlandığında `{"configured":true}` döner.

## GitHub Pages bağlantısı

GitHub Pages’in yayımladığı `index.html` içindeki `github-auth-origin` meta alanına Worker’ın HTTPS adresini girin. Kaynak sürümünde aynı alan `site/index.html` dosyasındadır. Sitenin **GitHub ile yönet** düğmesi artık GitHub yetkilendirmesini açar. Proje taslakları aynı site adresinde tarayıcınızda durur.
