package helma.scripting.rhino.extensions;

import helma.util.UrlGuard;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLConnection;
import org.apache.xmlrpc.XmlRpcClientException;
import org.apache.xmlrpc.XmlRpcTransport;
import org.apache.xmlrpc.XmlRpcTransportFactory;

/**
 * Sends XML-RPC requests through {@link UrlGuard}, so that only public hosts are requested and
 * the connection is pinned to the checked address. Redirects are not followed.
 */
final class GuardedXmlRpcTransport implements XmlRpcTransport, XmlRpcTransportFactory {
    private final URL url;
    private final boolean allowInternal;
    private final boolean allowProxied;
    private HttpURLConnection connection;

    GuardedXmlRpcTransport(URL url, boolean allowInternal, boolean allowProxied) {
        this.url = url;
        this.allowInternal = allowInternal;
        this.allowProxied = allowProxied;
    }

    public XmlRpcTransport createTransport() throws XmlRpcClientException {
        return new GuardedXmlRpcTransport(url, allowInternal, allowProxied);
    }

    public void setProperty(String propertyName, Object value) {
        // No settings: the URL and the guard options are fixed
    }

    public InputStream sendXmlRpc(byte[] request) throws IOException {
        URLConnection opened = UrlGuard.open(url, null, allowInternal, allowProxied);

        if (!(opened instanceof HttpURLConnection)) {
            throw new IOException("Refused to send an XML-RPC request to " + url.getProtocol() + " URL");
        }

        connection = (HttpURLConnection) opened;
        connection.setRequestMethod("POST");
        connection.setDoOutput(true);
        connection.setUseCaches(false);
        connection.setRequestProperty("Content-Type", "text/xml");
        connection.setRequestProperty("User-Agent", "Helma XML-RPC");
        connection.setFixedLengthStreamingMode(request.length);

        try (OutputStream out = connection.getOutputStream()) {
            out.write(request);
        }

        int status = connection.getResponseCode();

        if (status != HttpURLConnection.HTTP_OK) {
            throw new IOException("Unexpected response " + status + " " + connection.getResponseMessage());
        }

        return connection.getInputStream();
    }

    public void endClientRequest() {
        if (connection != null) {
            connection.disconnect();
            connection = null;
        }
    }
}
