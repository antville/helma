package helma.util;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Proxy;
import java.net.ProxySelector;
import java.net.Socket;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.URLConnection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;

/**
 * Guards server-side requests against SSRF: only http(s) URLs pointing to public hosts
 * are allowed, unless an application opts out with <code>allowInternalUrls = true</code>.
 */
public final class UrlGuard {
    // One shared instance, because the JDK keys its connection cache on the socket factory
    private static final SSLSocketFactory SOCKET_FACTORY =
            new CheckingSocketFactory((SSLSocketFactory) SSLSocketFactory.getDefault());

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

        Pattern literal = Pattern.compile("[0-9a-fA-F:.]+");

        for (String item : value.trim().split("[,\\s]+")) {
            // Only IP literals are accepted, so that no name is ever resolved here
            if (item.isEmpty() || !item.contains(".") && !item.contains(":") || !literal.matcher(item).matches()) {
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
            List<Proxy> proxies = selector.select(url.toURI());

            if (proxies != null && !proxies.isEmpty() && proxies.get(0).type() != Proxy.Type.DIRECT) {
                return proxies.get(0);
            }
        } catch (URISyntaxException ex) {
            throw new IOException("Invalid URL " + url);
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
            boolean useProxy = proxy != null && proxy != Proxy.NO_PROXY;
            return useProxy ? url.openConnection(proxy) : url.openConnection();
        }

        checkScheme(url);
        Proxy via = selectProxy(url, proxy);

        if (via != null) {
            if (!allowProxied) {
                throw new IOException("Refused to request " + url.getHost() +
                        " through a proxy, set allowProxiedUrls = true to allow this");
            }

            checkResolvable(url);
            return url.openConnection(via);
        }

        InetAddress address = resolve(url, false);

        if (url.getProtocol().equalsIgnoreCase("https")) {
            HttpsURLConnection connection = (HttpsURLConnection) url.openConnection(Proxy.NO_PROXY);
            connection.setSSLSocketFactory(SOCKET_FACTORY);
            return connection;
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

        return connection;
    }

    /**
     * Opens a stream like <code>URL.openStream()</code>, but with the checks of
     * {@link #open(URL, Proxy, boolean, boolean)}. Redirects are followed manually, so that every
     * hop is checked, up to the limit of the JDK (<code>http.maxRedirects</code>, 20 by default).
     */
    public static InputStream openStream(URL url, boolean allowInternal, boolean allowProxied)
            throws IOException {
        int maxRedirects = Integer.getInteger("http.maxRedirects", 20);

        for (int hops = 0; ; hops++) {
            URLConnection connection = open(url, null, allowInternal, allowProxied);

            if (!(connection instanceof HttpURLConnection) || allowInternal) {
                return connection.getInputStream();
            }

            HttpURLConnection http = (HttpURLConnection) connection;
            http.setInstanceFollowRedirects(false);
            int status = http.getResponseCode();
            String next = http.getHeaderField("Location");

            if (status < 300 || status >= 400 || status == 304 || next == null) {
                return http.getInputStream();
            }

            if (hops >= maxRedirects) {
                throw new IOException("Too many redirects");
            }

            http.disconnect();
            url = new URL(url, next);
        }
    }

    /**
     * Wraps the default socket factory to refuse sockets connected to non-public addresses
     * before the TLS handshake and any request data.
     */
    private static class CheckingSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate;

        CheckingSocketFactory(SSLSocketFactory delegate) {
            this.delegate = delegate;
        }

        private Socket verify(Socket socket) throws IOException {
            if (socket.getInetAddress() == null || !isPublic(socket.getInetAddress())) {
                socket.close();
                throw new IOException("Refused to request non-public host " + socket.getInetAddress());
            }
            return socket;
        }

        public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
            return delegate.createSocket(verify(s), host, port, autoClose);
        }

        public Socket createSocket(String host, int port) throws IOException {
            return delegate.createSocket(verify(new Socket(host, port)), host, port, true);
        }

        public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
            return delegate.createSocket(verify(new Socket(host, port, localHost, localPort)), host, port, true);
        }

        public Socket createSocket(InetAddress host, int port) throws IOException {
            return delegate.createSocket(verify(new Socket(host, port)), host.getHostName(), port, true);
        }

        public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
            return delegate.createSocket(verify(new Socket(address, port, localAddress, localPort)),
                    address.getHostName(), port, true);
        }

        public String[] getDefaultCipherSuites() {
            return delegate.getDefaultCipherSuites();
        }

        public String[] getSupportedCipherSuites() {
            return delegate.getSupportedCipherSuites();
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
                    (b[0] == 192 && b[1] == 168) ||
                    (b[0] == 198 && (b[1] == 18 || b[1] == 19)) ||
                    (b[0] == 198 && b[1] == 51 && b[2] == 100) ||
                    (b[0] == 203 && b[1] == 0 && b[2] == 113));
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
