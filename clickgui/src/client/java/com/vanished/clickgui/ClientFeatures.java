package com.vanished.clickgui;

import java.util.ArrayDeque;
import java.util.Deque;

import org.lwjgl.glfw.GLFW;

import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.fabricmc.fabric.api.client.rendering.v1.hud.HudElementRegistry;
import net.minecraft.client.Minecraft;
import net.minecraft.resources.Identifier;
import net.minecraft.util.Util;

public final class ClientFeatures {
    public static boolean pvpHud = true;
    public static boolean cpsCounter = true;
    public static boolean crosshair = true;
    public static boolean armorHud = true;

    private static final Deque<Long> LEFT_CLICKS = new ArrayDeque<>();
    private static boolean wasLeftDown;

    private ClientFeatures() {}

    public static void register() {
        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (client.player == null || client.getWindow() == null) {
                wasLeftDown = false;
                return;
            }
            boolean leftDown = GLFW.glfwGetMouseButton(client.getWindow().handle(), GLFW.GLFW_MOUSE_BUTTON_LEFT) == GLFW.GLFW_PRESS;
            if (leftDown && !wasLeftDown) LEFT_CLICKS.addLast(Util.getMillis());
            wasLeftDown = leftDown;
            long cutoff = Util.getMillis() - 1000L;
            while (!LEFT_CLICKS.isEmpty() && LEFT_CLICKS.peekFirst() < cutoff) LEFT_CLICKS.removeFirst();
        });

        HudElementRegistry.addLast(
            Identifier.fromNamespaceAndPath("vanished_clickgui", "client_hud"),
            (graphics, deltaTracker) -> {
                Minecraft client = Minecraft.getInstance();
                if (client.player == null || client.gui.hud.isHidden()) return;

                int y = 8;
                if (pvpHud) {
                    String health = "HP " + Math.round(client.player.getHealth() * 10f) / 10f
                        + "  XYZ " + client.player.getBlockX() + " "
                        + client.player.getBlockY() + " " + client.player.getBlockZ();
                    graphics.text(client.font, health, 8, y, 0xFFFFFFFF, true);
                    y += 12;
                }
                if (cpsCounter) {
                    graphics.text(client.font, "CPS " + LEFT_CLICKS.size(), 8, y, 0xFFB98CFF, true);
                    y += 12;
                }
                if (armorHud) {
                    graphics.text(client.font, "ARMOR " + client.player.getArmorValue(), 8, y, 0xFFB98CFF, true);
                }
                if (crosshair) {
                    int cx = graphics.guiWidth() / 2;
                    int cy = graphics.guiHeight() / 2;
                    graphics.fill(cx - 1, cy - 1, cx + 2, cy + 2, 0xFFB98CFF);
                }
            }
        );
    }
}
