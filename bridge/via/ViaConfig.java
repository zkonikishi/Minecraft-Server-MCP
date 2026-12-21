// SPDX-License-Identifier: AGPL-3.0-only
package mcp.via;

import com.viaversion.viaversion.api.protocol.packet.State;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.ChannelOutboundHandlerAdapter;
import io.netty.channel.ChannelPromise;
import net.lenni0451.lambdaevents.EventHandler;
import net.raphimc.netminecraft.packet.impl.login.C2SLoginAcknowledgedPacket;
import net.raphimc.viaproxy.ViaProxy;
import net.raphimc.viaproxy.plugins.ViaProxyPlugin;
import net.raphimc.viaproxy.plugins.events.Proxy2ServerChannelInitializeEvent;
import net.raphimc.viaproxy.plugins.events.types.ITyped;
import net.raphimc.viaproxy.proxy.session.ProxyConnection;

/** One-shot configuration state correction for ViaProxy 3.5.1 and build 50510545040. */
public final class ViaConfig extends ViaProxyPlugin {
    @Override public void onEnable() { ViaProxy.EVENT_MANAGER.register(this); }
    @Override public void onDisable() { ViaProxy.EVENT_MANAGER.unregister(this); }

    @EventHandler
    public void onChannel(Proxy2ServerChannelInitializeEvent event) {
        if (event.getType() != ITyped.Type.POST || event.isLegacyPassthrough()) return;
        var channel = event.getChannel();
        var connection = ProxyConnection.fromChannel(channel);
        if (connection == null || connection.getClientVersion() == null || connection.getServerVersion() == null) return;
        int client = connection.getClientVersion().getVersion();
        if ((client != 766 && client != 774) || connection.getServerVersion().getVersion() != 779) return;

        channel.pipeline().addLast("mcp-via-config", new ChannelOutboundHandlerAdapter() {
            @Override
            public void write(ChannelHandlerContext ctx, Object message, ChannelPromise promise) throws Exception {
                if (!(message instanceof C2SLoginAcknowledgedPacket)) {
                    super.write(ctx, message, promise);
                    return;
                }
                // Forward the original acknowledgement once. Via updates its protocol
                // state synchronously during this write, before the next client packet.
                var info = connection.getUserConnection().getProtocolInfo();
                boolean login = info.getClientState() == State.LOGIN && info.getServerState() == State.LOGIN;
                super.write(ctx, message, promise);
                ctx.pipeline().remove(this);
                if (login && !promise.isCancelled() && promise.cause() == null &&
                        info.getClientState() == State.PLAY && info.getServerState() == State.CONFIGURATION) {
                    info.setClientState(State.CONFIGURATION);
                    System.out.println("[MCPViaConfig] synchronized configuration " + client + " -> 779");
                }
            }
        });
    }
}
