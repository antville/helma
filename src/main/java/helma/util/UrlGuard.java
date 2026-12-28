package helma.util;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.Socket;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.URLConnection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;
import org.xml.sax.InputSource;

/**
 * Guards server-side requests against SSRF: only http(s) URLs pointing to public hosts
 * are allowed, unless an application opts out with <code>allowInternalUrls = true</code>.
 */
public final class UrlGuard {
    // One shared instance, because the JDK keys its connection cache on the socket factory
    private static final SSLSocketFactory SOCKET_FACTORY =
            new CheckingSocketFactory();

    /**
     * Addresses that are treated as public although they are not, set with the JVM option
     * <code>helma.urlguard.allowedAddresses</code> (IP addresses separated by commas or blanks,
     * no host names). Meant for the address that the host names of the own sites resolve to
     * inside a network, where a split-horizon DNS returns a private address for them.
     */
    private static final Set<InetAddress> ALLOWED_ADDRESSES =
            parseAllowedAddresses(System.getProperty("helma.urlguard.allowedAddresses"));

    private UrlGuard() {}

    private static Set<InetAddress> parseAllowedAddresses(String value) {
        Set<InetAddress> addresses = new HashSet<>();

        if (value == null) {
            return addresses;
        }

        // Only complete IPv4 addresses and IPv6 literals are accepted, so that no name is ever
        // resolved here (names like "cafe.de" or short forms like "10.1" would be looked up)
        Pattern ipv4 = Pattern.compile("((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])\\.){3}" +
                "(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])");
        Pattern ipv6 = Pattern.compile("[0-9a-fA-F:.]*:[0-9a-fA-F:.]*");

        for (String item : value.trim().split("[,\\s]+")) {
            if (item.isEmpty() || !ipv4.matcher(item).matches() && !ipv6.matcher(item).matches()) {
                if (!item.isEmpty()) {
                    System.err.println("UrlGuard: ignoring invalid address '" + item +
                            "' in helma.urlguard.allowedAddresses");
                }

                continue;
            }

            try {
                addresses.add(InetAddress.getByName(item));
            } catch (java.net.UnknownHostException ex) {
                System.err.println("UrlGuard: ignoring invalid address '" + item +
                        "' in helma.urlguard.allowedAddresses");
            }
        }

        return addresses;
    }

    /**
     * Throws an exception unless the server may request the given URL.
     *
     * @param url the URL about to be requested
     * @param allowInternal true to skip all checks (opt-out)
     */
    public static void check(URL url, boolean allowInternal) throws IOException {
        resolve(url, allowInternal);
    }

    /**
     * Resolves the host of a URL once and returns an address to connect to, or throws an
     * exception if the URL must not be requested.
     */
    private static InetAddress resolve(URL url, boolean allowInternal) throws IOException {
        if (allowInternal) {
            return null;
        }

        checkScheme(url);
        InetAddress[] addresses = InetAddress.getAllByName(url.getHost());

        for (InetAddress address : addresses) {
            if (!isPublic(address)) {
                throw new IOException("Refused to request non-public host " + url.getHost());
            }
        }

        return addresses[0];
    }

    private static void checkScheme(URL url) throws IOException {
        String protocol = url.getProtocol().toLowerCase();

        if (!protocol.equals("http") && !protocol.equals("https")) {
            throw new IOException("Refused to request URL with scheme " + protocol);
        }
    }

    /**
     * Returns the proxy to use for a URL, or null for a direct connection. An explicitly
     * given proxy wins, otherwise the JDK’s proxy settings (<code>http.proxyHost</code> etc.) apply.
     */
    private static Proxy selectProxy(URL url, Proxy proxy) throws IOException {
        if (proxy != null) {
            return proxy == Proxy.NO_PROXY ? null : proxy;
        }

        ProxySelector selector = ProxySelector.getDefault();

        if (selector == null) {
            return null;
        }

        try {
            // Select by scheme and host only: the full URL may contain characters that
            // java.net.URI rejects although java.net.URL accepts them. The host is passed as
            // authority, because URI does not accept host names with an underscore otherwise
            String authority = url.getPort() > -1 ? url.getHost() + ":" + url.getPort() : url.getHost();
            List<Proxy> proxies = selector.select(
                    new URI(url.getProtocol(), authority, "/", null, null));

            if (proxies != null && !proxies.isEmpty() && proxies.get(0).type() != Proxy.Type.DIRECT) {
                return proxies.get(0);
            }
        } catch (URISyntaxException ex) {
            throw new IOException("Invalid host in URL " + url.getHost());
        }

        return null;
    }

    /**
     * Partial check for requests through a proxy: a host name is resolved by the proxy and not
     * by us, so only hosts that we can resolve ourselves (IP addresses, internal names) are checked.
     */
    private static void checkResolvable(URL url) throws IOException {
        InetAddress[] addresses;

        try {
            addresses = InetAddress.getAllByName(url.getHost());
        } catch (java.net.UnknownHostException ex) {
            return;
        }

        for (InetAddress address : addresses) {
            if (!isPublic(address)) {
                throw new IOException("Refused to request non-public host " + url.getHost());
            }
        }
    }

    /**
     * Opens a connection to a URL after checking it, defending against DNS rebinding:
     * <code>http</code> connections go to the validated address with the original Host header,
     * for <code>https</code> the address actually connected to is checked before anything is sent.
     * Redirects are not followed by the returned connection, because the JDK would not check
     * their targets: follow them yourself (see {@link #openStream(URL, boolean, boolean)}).
     * Connections through a proxy (explicitly given or configured for the JVM) are refused
     * unless <code>allowProxiedUrls = true</code>. They are not pinned, because the proxy
     * resolves the host itself: only the scheme and the hosts that can be resolved locally are
     * checked, the rest is up to the proxy.
     * Pinning <code>http</code> requires the JVM option
     * <code>-Dsun.net.http.allowRestrictedHeaders=true</code> (to send the Host header).
     *
     * @param url the URL to request
     * @param proxy the proxy to use or null
     * @param allowInternal true to skip all checks (opt-out)
     * @param allowProxied true to allow requests through a proxy, which cannot be pinned
     */
    public static URLConnection open(URL url, Proxy proxy, boolean allowInternal, boolean allowProxied)
            throws IOException {
        if (allowInternal) {
            return proxy != null ? url.openConnection(proxy) : url.openConnection();
        }

        checkScheme(url);
        Proxy via = selectProxy(url, proxy);

        if (via != null) {
            if (!allowProxied) {
                throw new IOException("Refused to request " + url.getHost() +
                        " through a proxy, set allowProxiedUrls = true to allow this");
            }

            checkResolvable(url);
            return noRedirects(url.openConnection(via));
        }

        InetAddress address = resolve(url, false);

        if (url.getProtocol().equalsIgnoreCase("https")) {
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection(Proxy.NO_PROXY);
            connection.setSSLSocketFactory(SOCKET_FACTORY);
            return noRedirects(connection);
        }

        String ip = address.getHostAddress().replaceAll("%.*$", "");
        URL target = new URL(url.getProtocol(), ip.indexOf(':') > -1 ? "[" + ip + "]" : ip,
                url.getPort(), url.getFile());
        URLConnection connection = target.openConnection(Proxy.NO_PROXY);
        // Never include user info in the Host header
        connection.setRequestProperty("Host",
                url.getPort() > -1 ? url.getHost() + ":" + url.getPort() : url.getHost());

        if (connection.getRequestProperty("Host") == null) {
            // Restricted headers are not allowed (property was set too late): fail closed
            throw new IOException("Cannot pin the connection to " + url.getHost() +
                    ", please start the JVM with -Dsun.net.http.allowRestrictedHeaders=true" +
                    " or set allowInternalUrls = true");
        }

        return noRedirects(connection);
    }

    /**
     * Switches off the JDK’s own redirect following of guarded connections, which would not
     * check the target of a redirect. Callers follow redirects themselves, hop by hop.
     */
    private static URLConnection noRedirects(URLConnection connection) {
        if (connection instanceof HttpURLConnection) {
            ((HttpURLConnection) connection).setInstanceFollowRedirects(false);
        }

        return connection;
    }

    /**
     * Opens a stream like <code>URL.openStream()</code>, but with the checks of
     * {@link #open(URL, Proxy, boolean, boolean)}. Redirects are followed manually, so that every
     * hop is checked, up to the limit of the JDK (<code>http.maxRedirects</code>, 20 by default).
     */
    public static InputStream openStream(URL url, boolean allowInternal, boolean allowProxied)
            throws IOException {
        return openSource(url, allowInternal, allowProxied).getByteStream();
    }

    /**
     * Like {@link #openStream(URL, boolean, boolean)}, but returns a source for XML parsers. Its
     * system identifier is the URL after all redirects, which relative references in the document
     * are resolved against.
     */
    public static InputSource openSource(URL url, boolean allowInternal, boolean allowProxied)
            throws IOException {
        int maxRedirects = Integer.getInteger("http.maxRedirects", 20);

        for (int hops = 0; ; hops++) {
            URLConnection connection = open(url, null, allowInternal, allowProxied);

            if (!(connection instanceof HttpURLConnection) || allowInternal) {
                // The JDK follows redirects itself, the final URL is only known afterwards
                InputStream in = connection.getInputStream();
                return createSource(in, connection.getURL());
            }

            HttpURLConnection http = (HttpURLConnection) connection;
            http.setInstanceFollowRedirects(false);
            int status = http.getResponseCode();
            String next = http.getHeaderField("Location");

            if (status < 300 || status >= 400 || status == 304 || next == null) {
                // Not the URL of the connection, which contains the pinned address
                return createSource(http.getInputStream(), url);
            }

            if (hops >= maxRedirects) {
                throw new IOException("Too many redirects");
            }

            http.disconnect();
            url = new URL(url, next);
        }
    }

    private static InputSource createSource(InputStream in, URL url) {
        InputSource source = new InputSource(in);
        source.setSystemId(url.toString());
        return source;
    }

    /**
     * Wraps the default socket factory to refuse sockets connected to non-public addresses
     * before the TLS handshake and any request data.
     */
    private static class CheckingSocketFactory extends SSLSocketFactory {
        // Looked up on every use, so that a default factory set by an application with
        // HttpsURLConnection.setDefaultSSLSocketFactory() (a custom trust store, for example) still applies
        private SSLSocketFactory delegate() {
            return HttpsURLConnection.getDefaultSSLSocketFactory();
        }

        private Socket verify(Socket socket) throws IOException {
            if (socket.getInetAddress() == null || !isPublic(socket.getInetAddress())) {
                socket.close();
                throw new IOException("Refused to request non-public host " + socket.getInetAddress());
            }
            return socket;
        }

        public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
            return delegate().createSocket(verify(s), host, port, autoClose);
        }

        public Socket createSocket(String host, int port) throws IOException {
            return delegate().createSocket(verify(new Socket(host, port)), host, port, true);
        }

        public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
            return delegate().createSocket(verify(new Socket(host, port, localHost, localPort)), host, port, true);
        }

        public Socket createSocket(InetAddress host, int port) throws IOException {
            return delegate().createSocket(verify(new Socket(host, port)), host.getHostName(), port, true);
        }

        public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
            return delegate().createSocket(verify(new Socket(address, port, localAddress, localPort)),
                    address.getHostName(), port, true);
        }

        public String[] getDefaultCipherSuites() {
            return delegate().getDefaultCipherSuites();
        }

        public String[] getSupportedCipherSuites() {
            return delegate().getSupportedCipherSuites();
        }
    }

    /**
     * Returns true if the address is neither a loopback, private, link-local, multicast
     * nor any other special-purpose address, or if it is listed in the JVM option
     * <code>helma.urlguard.allowedAddresses</code>.
     */
    public static boolean isPublic(InetAddress address) {
        if (ALLOWED_ADDRESSES.contains(address)) {
            return true;
        }

        if (address.isLoopbackAddress() || address.isAnyLocalAddress() ||
                address.isLinkLocalAddress() || address.isSiteLocalAddress() ||
                address.isMulticastAddress()) {
            return false;
        }

        byte[] raw = address.getAddress();
        int[] b = new int[raw.length];

        for (int i = 0; i < raw.length; i++) {
            b[i] = raw[i] & 0xff;
        }

        if (b.length == 4) {
            return !(b[0] == 0 || b[0] == 10 || b[0] == 127 || b[0] >= 224 ||
                    (b[0] == 100 && b[1] >= 64 && b[1] <= 127) ||
                    (b[0] == 169 && b[1] == 254) ||
                    (b[0] == 172 && b[1] >= 16 && b[1] <= 31) ||
                    (b[0] == 192 && b[1] == 0 && (b[2] == 0 || b[2] == 2)) ||
                    (b[0] == 192 && b[1] == 88 && b[2] == 99) ||
                    (b[0] == 192 && b[1] == 168) ||
                    (b[0] == 198 && (b[1] == 18 || b[1] == 19)) ||
                    (b[0] == 198 && b[1] == 51 && b[2] == 100) ||
                    (b[0] == 203 && b[1] == 0 && b[2] == 113));
        }

        // NAT64 (64:ff9b::/96): check the embedded IPv4 address, so that hosts on IPv6-only
        // networks that reach IPv4 sites through a NAT64 gateway keep working
        if (b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b) {
            boolean prefix = true;

            for (int i = 4; i < 12; i++) {
                prefix = prefix && b[i] == 0;
            }

            if (prefix) {
                try {
                    return isPublic(InetAddress.getByAddress(new byte[] {raw[12], raw[13], raw[14], raw[15]}));
                } catch (java.net.UnknownHostException ex) {
                    return false;
                }
            }
        }

        // IPv6: only global unicast (2000::/3) minus special-purpose ranges
        if ((b[0] & 0xe0) != 0x20) {
            return false;
        }

        if (b[0] == 0x20 && b[1] == 0x01 && (b[2] < 0x02 || (b[2] == 0x0d && b[3] == 0xb8))) {
            return false; // 2001::/23 and 2001:db8::/32
        }

        if (b[0] == 0x20 && b[1] == 0x02) {
            // 6to4: check the embedded IPv4 address
            try {
                byte[] embedded = {raw[2], raw[3], raw[4], raw[5]};
                return isPublic(InetAddress.getByAddress(embedded));
            } catch (java.net.UnknownHostException ex) {
                return false;
            }
        }

        return true;
    }
}
